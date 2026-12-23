"""Builds src/studio/separation/voice.onnx from the "2stems" model published by Deezer with Spleeter.

    curl -LO https://github.com/deezer/spleeter/releases/download/v1.4.0/2stems.tar.gz
    mkdir 2stems && tar xzf 2stems.tar.gz -C 2stems
    pip install tensorflow-cpu==2.22.1 onnx==1.24.0
    python tools/separation-model.py 2stems/model src/studio/separation/voice.onnx

Two identical networks estimate the voice and the accompaniment; the result is the share of the voice.
Weights are stored on 8 bits, with one scale per output channel: 20 MB instead of 79.
"""
import sys

import numpy as np
import onnx
import tensorflow as tf
from onnx import TensorProto, helper, numpy_helper

checkpoint = tf.train.load_checkpoint(sys.argv[1])
SHAPE = [1, 2, 512, 1536]  # Batch, channels, frames, frequencies: see dsp.ts.
nodes, constants = [], []


def add(kind, inputs, output, **attributes):
    nodes.append(helper.make_node(kind, inputs, [output], **attributes))
    return output


def constant(name, value):
    constants.append(numpy_helper.from_array(np.asarray(value), name))
    return name


def variable(kind, index, field):
    return checkpoint.get_tensor(f"{kind}_{index}/{field}" if index else f"{kind}/{field}").astype(np.float32)


def kernel(name, kind, index):
    # TensorFlow puts the channels last, and those of the result before those of the input when it upsamples.
    weights = variable(kind, index, "kernel").transpose(3, 2, 0, 1)
    if weights.size < 2000:
        return constant(name, weights)
    scale = np.abs(weights).max(axis=(1, 2, 3), keepdims=True) / 127
    scale[scale == 0] = 1
    constant(f"{name}_q", np.round(weights / scale).astype(np.int8))
    constant(f"{name}_s", scale.astype(np.float32))
    return add("Mul", [add("Cast", [f"{name}_q"], f"{name}_f", to=TensorProto.FLOAT), f"{name}_s"], name)


def convolve(x, index, last=False):
    name = f"conv{index}"
    options = dict(kernel_shape=[4, 4], dilations=[2, 2], pads=[3, 3, 3, 3]) if last else dict(kernel_shape=[5, 5], strides=[2, 2], pads=[1, 1, 2, 2])
    return add("Conv", [x, kernel(f"{name}_w", "conv2d", index), constant(f"{name}_b", variable("conv2d", index, "bias"))], name, **options)


def upsample(x, index):
    name = f"up{index}"
    inputs = [x, kernel(f"{name}_w", "conv2d_transpose", index), constant(f"{name}_b", variable("conv2d_transpose", index, "bias"))]
    return add("Relu", [add("ConvTranspose", inputs, name, kernel_shape=[5, 5], strides=[2, 2], pads=[1, 1, 2, 2])], f"{name}r")


def normalise(x, index):
    fields = ("gamma", "beta", "moving_mean", "moving_variance")
    inputs = [constant(f"bn{index}_{f}", variable("batch_normalization", index, f)) for f in fields]
    return add("BatchNormalization", [x, *inputs], f"bn{index}", epsilon=1e-3)


def power(k):
    """One network: six layers down, six layers up, each joined to the one of the same size."""
    x, sizes = "magnitude", []
    for layer in range(6):
        sizes.append(convolve(x, k * 7 + layer))
        if layer < 5:
            x = add("LeakyRelu", [normalise(sizes[-1], k * 12 + layer)], f"down{k}_{layer}", alpha=0.2)
    x = sizes[5]
    for layer in range(6):
        x = normalise(upsample(x, k * 6 + layer), k * 12 + 6 + layer)
        if layer < 5:
            x = add("Concat", [sizes[4 - layer], x], f"join{k}_{layer}", axis=1)
    share = add("Sigmoid", [convolve(x, k * 7 + 6, last=True)], f"share{k}")
    estimate = add("Mul", [share, "magnitude"], f"estimate{k}")
    return add("Mul", [estimate, estimate], f"power{k}")


voice, band = power(0), power(1)
total = add("Add", [add("Add", [voice, band], "sum"), constant("tiny", np.float32(1e-10))], "total")
add("Div", [add("Add", [voice, constant("half", np.float32(5e-11))], "voice"), total], "mask")

info = lambda name: helper.make_tensor_value_info(name, TensorProto.FLOAT, SHAPE)
graph = helper.make_graph(nodes, "voice", [info("magnitude")], [info("mask")], constants)
model = helper.make_model(graph, opset_imports=[helper.make_opsetid("", 17)], ir_version=8)
model.doc_string = "Converted from Spleeter 2stems, Copyright (c) 2019-present Deezer SA, MIT License."
onnx.checker.check_model(model, full_check=True)
onnx.save(model, sys.argv[2])
