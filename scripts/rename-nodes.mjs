#!/usr/bin/env node
// GLBの中の名前を、ゲームの世界の名前へ置き換える。形、材質、custom propertyの値は変えない。
// 使い方: rename-nodes.mjs <file.glb> <新しいasset_id> 前=後 [前=後 ...]
import { readFileSync, writeFileSync } from 'node:fs';

const [file, assetId, ...pairs] = process.argv.slice(2);
const renames = pairs.map((pair) => pair.split('='));
const source = readFileSync(file);
const jsonLength = source.readUInt32LE(12);
const json = JSON.parse(source.subarray(20, 20 + jsonLength).toString());
for (const list of [json.nodes, json.meshes, json.materials, json.scenes]) {
  for (const entry of list ?? []) {
    for (const [before, after] of renames) entry.name = entry.name?.replace(before, after);
    if (entry.extras?.asset_id) entry.extras.asset_id = assetId;
  }
}
let text = Buffer.from(JSON.stringify(json));
text = Buffer.concat([text, Buffer.alloc((4 - (text.length % 4)) % 4, 0x20)]);
const rest = source.subarray(20 + jsonLength);
const header = Buffer.from(source.subarray(0, 20));
header.writeUInt32LE(20 + text.length + rest.length, 8);
header.writeUInt32LE(text.length, 12);
writeFileSync(file, Buffer.concat([header, text, rest]));
