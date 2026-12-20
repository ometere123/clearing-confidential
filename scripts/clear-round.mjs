#!/usr/bin/env node
import { readFileSync } from 'node:fs';
import { resolve } from 'node:path';
import { fileURLToPath } from 'node:url';
import { solveClearingRound, verifyClearingRoundCertificate } from '../packages/clearing-math/src/index.mjs';

const root = resolve(fileURLToPath(new URL('..', import.meta.url)));
const inputPath = process.argv[2] ? resolve(process.argv[2]) : resolve(root, 'examples/clearing-round.json');
const input = JSON.parse(readFileSync(inputPath, 'utf8'));
const result = solveClearingRound(input);
const verification = verifyClearingRoundCertificate(input, result);
if (!verification.valid) throw new Error('Independent certificate check failed.');
process.stdout.write(`${JSON.stringify({ ...result, independentlyVerified: true }, null, 2)}\n`);
