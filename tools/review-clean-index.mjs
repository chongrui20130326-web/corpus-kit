import fs from 'node:fs';
import { reviewChapterCandidates } from './clean-number/chapter-index.mjs';
const input = process.argv[2];
const data = JSON.parse(fs.readFileSync(input, 'utf8'));
const reject = await reviewChapterCandidates(data.result.chapters, 'qwen3.5:9b-uncensored-q8_0_64K', async (body) => {
  const response = await fetch('http://127.0.0.1:4175/api/console/chat', {method:'POST',headers:{'Content-Type':'application/json'},body:JSON.stringify(body)});
  const result = await response.json(); if(!result.ok) throw Error(result.error); return result;
});
console.log(JSON.stringify({reject, retained:data.result.chapters.length-reject.length},null,2));
