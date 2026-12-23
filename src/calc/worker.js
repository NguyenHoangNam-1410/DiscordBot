"use strict";
const { parentPort, workerData } = require("node:worker_threads");
const { parseInput, CalcError } = require("./parser");
const { compute } = require("./engine");

try {
  parentPort.postMessage({ lines: compute(parseInput(workerData)) });
} catch (error) {
  parentPort.postMessage({
    error:
      error instanceof CalcError
        ? error.message
        : "Bot chưa tính được biểu thức này.",
  });
}
