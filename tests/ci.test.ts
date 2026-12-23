import { expect, it } from 'vitest'
import workflow from '../.github/workflows/ci.yml?raw'

it('runs every browser test on each pull request', () => {
  const NOT_TESTS = ['capacity', 'music-folder']
  const run = [...workflow.matchAll(/^ {10}- ([a-z][a-z -]*)$/gm)].flatMap(([, names]) => names.split(' '))
  const written = Object.keys(import.meta.glob('../e2e/*.mjs')).map((path) => path.replace(/.*\/|\.mjs$/g, ''))
  expect(run.sort()).toEqual(written.filter((name) => !NOT_TESTS.includes(name)).sort())
})
