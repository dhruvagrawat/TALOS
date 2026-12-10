#!/usr/bin/env node
// Build the Rust brain (crates/talos-brain) to WebAssembly and copy it into
// packages/brain/wasm/. Requires Rust + `rustup target add wasm32-unknown-unknown`.
import { execFileSync } from 'node:child_process';
import { copyFileSync, mkdirSync, statSync } from 'node:fs';
import { dirname, join } from 'node:path';
import { fileURLToPath } from 'node:url';

const root = join(dirname(fileURLToPath(import.meta.url)), '..');
execFileSync('cargo', ['build', '--release', '--target', 'wasm32-unknown-unknown', '-p', 'talos-brain'], { cwd: root, stdio: 'inherit' });
const src = join(root, 'target/wasm32-unknown-unknown/release/talos_brain.wasm');
const dst = join(root, 'packages/brain/wasm/talos_brain.wasm');
mkdirSync(dirname(dst), { recursive: true });
copyFileSync(src, dst);
console.log(`wrote ${dst} (${(statSync(dst).size / 1024).toFixed(0)} KiB)`);
