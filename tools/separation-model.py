"""Builds the two networks of src/studio/separation from the models published by Deezer with Spleeter.

    curl -LO https://github.com/deezer/spleeter/releases/download/v1.4.0/2stems.tar.gz
    curl -LO https://github.com/deezer/spleeter/releases/download/v1.4.0/4stems.tar.gz
    mkdir 2stems 4stems && tar xzf 2stems.tar.gz -C 2stems && tar xzf 4stems.tar.gz -C 4stems
    pip install tensorflow-cpu==2.22.1 onnx==1.24.0
    python tools/separation-model.py 2stems 2stems/model src/studio/separation/voice.onnx
    python tools/separation-model.py 4stems 4stems/model src/studio/separation/rhythm.onnx

The second one is then cut in two files, rhythm.1.onnx and rhythm.2.onnx, joined again when loaded:
no file of the site is over 25 MB.

One network per instrument estimates its spectrum; the result is the share of each one in the whole.
2stems: voice and accompaniment, and only the share of the voice is kept (20 MB instead of 79).
4stems: voice, drums, bass and the rest, and the shares of the first three are kept (38 MB).
Weights are stored on 8 bits, with one scale per output channel.
"""
import sys

import numpy as np
import onnx
import tensorflow as tf
from onnx import TensorProto, helper, numpy_helper

four = sys.argv[1] == "4stems"
checkpoint = tf.train.load_checkpoint(sys.argv[2])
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


def activate(x, output):
    """The 4stems networks were trained with ELU; 2stems uses a leaky ramp going down and a plain one going up."""
    if four:
        return add("Elu", [x], output, alpha=1.0)
    return add("LeakyRelu", [x], output, alpha=0.2)


def upsample(x, index):
    name = f"up{index}"
    inputs = [x, kernel(f"{name}_w", "conv2d_transpose", index), constant(f"{name}_b", variable("conv2d_transpose", index, "bias"))]
    x = add("ConvTranspose", inputs, name, kernel_shape=[5, 5], strides=[2, 2], pads=[1, 1, 2, 2])
    return activate(x, f"{name}r") if four else add("Relu", [x], f"{name}r")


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
            x = activate(normalise(sizes[-1], k * 12 + layer), f"down{k}_{layer}")
    x = sizes[5]
    for layer in range(6):
        x = normalise(upsample(x, k * 6 + layer), k * 12 + 6 + layer)
        if layer < 5:
            x = add("Concat", [sizes[4 - layer], x], f"join{k}_{layer}", axis=1)
    share = add("Sigmoid", [convolve(x, k * 7 + 6, last=True)], f"share{k}")
    estimate = add("Mul", [share, "magnitude"], f"estimate{k}")
    return add("Mul", [estimate, estimate], f"power{k}")


# Spleeter builds one network per instrument, in this order: voice, then accompaniment, or drums, bass and the rest.
powers = [power(k) for k in range(4 if four else 2)]
total = powers[0]
for i, one in enumerate(powers[1:]):
    total = add("Add", [total, one], f"sum{i}")
total = add("Add", [total, constant("tiny", np.float32(1e-10))], "total")
# What silence is shared between equally.
share = constant("even", np.float32(1e-10 / len(powers)))
found = 3 if four else 1
masks = [add("Div", [add("Add", [powers[i], share], f"part{i}"), total], f"mask{i}" if four else "mask") for i in range(found)]
if four:
    add("Concat", masks, "mask", axis=0)

info = lambda name, shape: helper.make_tensor_value_info(name, TensorProto.FLOAT, shape)
graph = helper.make_graph(nodes, "separation", [info("magnitude", SHAPE)], [info("mask", [found, *SHAPE[1:]] if four else SHAPE)], constants)
model = helper.make_model(graph, opset_imports=[helper.make_opsetid("", 17)], ir_version=8)
model.doc_string = f"Converted from Spleeter {sys.argv[1]}, Copyright (c) 2019-present Deezer SA, MIT License."
onnx.checker.check_model(model, full_check=True)
if four:
    data = model.SerializeToString()
    middle = (len(data) + 1) // 2
    for number, piece in enumerate((data[:middle], data[middle:]), 1):
        with open(sys.argv[3].replace(".onnx", f".{number}.onnx"), "wb") as file:
            file.write(piece)
else:
    onnx.save(model, sys.argv[3])
