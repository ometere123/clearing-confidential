#!/usr/bin/env node
import { createHash } from 'node:crypto';
import { readFileSync, writeFileSync } from 'node:fs';
import { resolve } from 'node:path';
import { performance } from 'node:perf_hooks';
import { solveClearingRound, verifyClearingRoundCertificate } from '../packages/clearing-math/src/index.mjs';

const inputPath = resolve(process.argv[2] ?? 'examples/clearing-round-12p18.json');
const resultPath = resolve(process.argv[3] ?? inputPath.replace(/\.json$/u, '-result.json'));
const inputBytes = readFileSync(inputPath);
const input = JSON.parse(inputBytes.toString('utf8'));

let started = performance.now();
const result = solveClearingRound(input);
const solverMs = performance.now() - started;

started = performance.now();
const verification = verifyClearingRoundCertificate(input, result);
const checkerMs = performance.now() - started;
if (!verification.valid) throw new Error('Independent certificate check failed.');

const resultBytes = `${JSON.stringify({ ...result, independentlyVerified: true }, null, 2)}\n`;
writeFileSync(resultPath, resultBytes);
const sha256 = (bytes) => createHash('sha256').update(bytes).digest('hex');
process.stdout.write(`${JSON.stringify({
  roundId: result.roundId,
  status: result.status,
  searchSpace: result.certificate.searchSpace,
  feasibleAssignments: result.certificate.feasibleAssignments,
  solverMs: Number(solverMs.toFixed(3)),
  checkerMs: Number(checkerMs.toFixed(3)),
  independentlyVerified: verification.valid,
  objective: result.objective,
  node: process.version,
  platform: `${process.platform}-${process.arch}`,
  inputSha256: sha256(inputBytes),
  resultSha256: sha256(resultBytes),
  resultPath,
}, null, 2)}\n`);
