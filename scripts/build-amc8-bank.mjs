#!/usr/bin/env node
/**
 * Build AMC 8 bank from AoPS-sourced amc2k parquet (+ optional local enrichments).
 *
 * Sources:
 *   - scripts/tmp-amc/amc2k.parquet (zypchn/amc2k)
 *   - scripts/tmp-amc8/*.tex (user LaTeX pack, e.g. 2024)
 *   - scripts/tmp-amc8/2020AMC8Combine.txt (from user DOCX)
 *
 * Usage: node scripts/build-amc8-bank.mjs
 * Writes: src/data/questions-amc8.json
 */
import { existsSync, readFileSync, readdirSync, writeFileSync } from "node:fs";
import { dirname, join } from "node:path";
import { fileURLToPath } from "node:url";
import { spawnSync } from "node:child_process";

const root = join(dirname(fileURLToPath(import.meta.url)), "..");
const tmpAmc = join(root, "scripts", "tmp-amc");
const tmpAmc8 = join(root, "scripts", "tmp-amc8");
const LETTERS = ["A", "B", "C", "D", "E"];

function stripAsy(text) {
  return String(text)
    .replace(/\[asy\][\s\S]*?\[\/asy\]/gi, "")
    .replace(/```(?:asy|asymptote)[^\n]*\n[\s\S]*?```/gi, "")
    .replace(/\n{3,}/g, "\n\n")
    .trim();
}

function cleanLatex(text) {
  return stripAsy(text).replace(/\u00a0/g, " ").replace(/[ \t]+\n/g, "\n").trim();
}

function parseChoices(problemText) {
  const text = cleanLatex(problemText);
  const marker =
    /(?:\$\s*)?\\(?:textbf|mathrm|text)\{[^{}]*\(([A-E])\)[^{}]*\}(?:\s*\$)?\s*\\?\s*/g;
  const matches = [...text.matchAll(marker)];
  if (matches.length < 5) return null;
  let startIdx = -1;
  for (let i = 0; i <= matches.length - 5; i++) {
    if (matches.slice(i, i + 5).map((m) => m[1]).join("") === "ABCDE") startIdx = i;
  }
  if (startIdx < 0) return null;
  const run = matches.slice(startIdx, startIdx + 5);
  const stem = text.slice(0, run[0].index).trim();
  const choices = [];
  for (let i = 0; i < 5; i++) {
    const from = run[i].index + run[i][0].length;
    const to = i < 4 ? run[i + 1].index : text.length;
    let choice = text
      .slice(from, to)
      .replace(/\\qquad|\\quad|\\,|~/g, " ")
      .replace(/\\ /g, " ")
      .replace(/\$\s*$/g, "")
      .replace(/^\s*\$/g, "")
      .replace(/\s+/g, " ")
      .trim();
    if (choice && !choice.includes("$") && /[\\^_{}]/.test(choice)) choice = `$${choice}$`;
    choices.push(choice || LETTERS[i]);
  }
  if (!stem || choices.some((c) => !c)) return null;
  return { stem, choices };
}

function extractAnswer(solution, fallback) {
  if (fallback && LETTERS.includes(String(fallback).toUpperCase())) {
    return String(fallback).toUpperCase();
  }
  const s = String(solution ?? "");
  const patterns = [
    /\\boxed\{\\textbf\{\(([A-E])\)/i,
    /\\boxed\{\\textbf\{([A-E])\}/i,
    /\\boxed\{\(([A-E])\)/i,
    /\\boxed\{([A-E])\}/i,
    /\\textbf\{\(([A-E])\)\s*\}/i,
    /\\ans\{([A-E])\}/i,
    /ANS:\s*([A-E])\b/i,
    /answer is\s*\(([A-E])\)/i,
  ];
  for (const pat of patterns) {
    const m = s.match(pat);
    if (m) return m[1].toUpperCase();
  }
  return null;
}

function bucketFor(n) {
  if (n <= 10) return { bucket: "1-10", difficulty: "Easy" };
  if (n <= 20) return { bucket: "11-20", difficulty: "Medium" };
  return { bucket: "21-25", difficulty: "Hard" };
}

function classifyTopic(stem, solution = "") {
  const stemL = String(stem ?? "").toLowerCase();
  const solL = String(solution ?? "").toLowerCase();
  const scores = {
    Geometry: 0,
    "Number Theory": 0,
    "Counting & Probability": 0,
    Algebra: 0,
  };
  const bump = (t, n, where = "stem") => {
    scores[t] += where === "stem" ? n : Math.max(1, Math.round(n * 0.35));
  };
  const scan = (text, where) => {
    if (/\b(triangle|circle|square|rectangle|hexagon|pentagon|polygon|cube|sphere|cylinder|cone|pyramid|angle|perimeter|area|volume|radius|diameter|chord|arc|coordinate)\b/.test(text))
      bump("Geometry", 4, where);
    if (/\b(prime|divisible|divisor|gcd|lcm|modulo|remainder|digit|base[- ]\d+|palindrome|perfect square)\b/.test(text))
      bump("Number Theory", 4, where);
    if (/\b(probability|random|ways|arrangement|permutation|combination|dice|coin|cards?)\b/.test(text) || /\\binom/.test(text))
      bump("Counting & Probability", 5, where);
    if (/\b(equation|polynomial|sequence|percent|average|mean|median|expression|function|ratio|proportion)\b/.test(text))
      bump("Algebra", 3, where);
  };
  scan(stemL, "stem");
  scan(solL, "sol");
  const ranked = Object.entries(scores).sort((a, b) => b[1] - a[1] || a[0].localeCompare(b[0]));
  return ranked[0][1] === 0 ? "Algebra" : ranked[0][0];
}

function parseAoPSUrl(url) {
  const m = String(url).match(
    /\/(\d{4})_(Fall_)?AMC_8([ABP]?)_Problems\/Problem_(\d+)/i
  );
  if (!m) return null;
  return {
    year: Number(m[1]),
    fall: Boolean(m[2]),
    problemNumber: Number(m[4]),
    practice: (m[3] || "").toUpperCase() === "P",
  };
}

function makeId({ year, problemNumber, fall, practice }) {
  if (practice) return `amc8-${year}p-${problemNumber}`;
  if (fall) return `amc8-${year}f-${problemNumber}`;
  return `amc8-${year}-${problemNumber}`;
}

function ensureAmc2kJsonl() {
  const parquet = join(tmpAmc, "amc2k.parquet");
  const outPath = join(tmpAmc, "amc2k.jsonl");
  if (!existsSync(parquet)) throw new Error(`Missing ${parquet}`);
  if (existsSync(outPath) && readFileSync(outPath, "utf8").split("\n").filter(Boolean).length > 1000) {
    return outPath;
  }
  const py = `
import pandas as pd, json
df = pd.read_parquet(${JSON.stringify(parquet)})
with open(${JSON.stringify(outPath)}, "w") as f:
    for _, row in df.iterrows():
        f.write(json.dumps({"id": row["id"], "problem": row["problem"], "solution": row["solution"], "url": row["url"]}, ensure_ascii=False) + "\\n")
print(len(df))
`;
  const r = spawnSync("python3", ["-c", py], { encoding: "utf8" });
  if (r.status !== 0) throw new Error(r.stderr || "parquet convert failed");
  return outPath;
}

function parsePlainChoices(block) {
  const m = block.match(
    /\(A\)\s*([\s\S]*?)\s*\(B\)\s*([\s\S]*?)\s*\(C\)\s*([\s\S]*?)\s*\(D\)\s*([\s\S]*?)\s*\(E\)\s*([\s\S]*?)(?:\s*ANS:|\s*$)/i
  );
  if (!m) return null;
  const stem = block.slice(0, m.index).replace(/^\d+\.\s*/, "").trim();
  const choices = m.slice(1, 6).map((c) => c.replace(/\s+/g, " ").trim());
  if (!stem || choices.some((c) => !c)) return null;
  return { stem, choices };
}

function loadDocx2020(byId) {
  const path = join(tmpAmc8, "2020AMC8Combine.txt");
  if (!existsSync(path)) return 0;
  const text = readFileSync(path, "utf8");
  const parts = text.split(/\n(?=\d{1,2}\.\s)/);
  let n = 0;
  for (const part of parts) {
    const hm = part.match(/^(\d{1,2})\.\s/);
    if (!hm) continue;
    const problemNumber = Number(hm[1]);
    if (problemNumber < 1 || problemNumber > 25) continue;
    const ansM = part.match(/\bANS:\s*([A-E])\b/i);
    const parsed = parsePlainChoices(part);
    if (!parsed) continue;
    const answer = ansM ? ansM[1].toUpperCase() : null;
    const id = makeId({ year: 2020, problemNumber, fall: false, practice: false });
    const prev = byId.get(id);
    byId.set(id, {
      id,
      year: 2020,
      problemNumber,
      fall: false,
      practice: false,
      stem: prev?.stem || parsed.stem,
      choices: prev?.choices || parsed.choices,
      answer: prev?.answer || answer,
      solution:
        prev?.solution ||
        (answer ? "The correct answer is $\\boxed{" + answer + "}$." : ""),
    });
    n += 1;
  }
  return n;
}

function loadLatex2024(byId) {
  const problemsTex = join(tmpAmc8, "2024AMC8-Problems.tex");
  if (!existsSync(problemsTex)) return 0;
  const listing = readFileSync(problemsTex, "utf8");
  const items = [...listing.matchAll(/\\item\[(\d+)\.\]\s*\\prob\{([^}]+)\}/g)];
  let n = 0;
  for (const [, numStr, fileBase] of items) {
    const problemNumber = Number(numStr);
    const texPath = join(tmpAmc8, `${fileBase}.tex`);
    if (!existsSync(texPath)) continue;
    let raw = readFileSync(texPath, "utf8");
    raw = raw.replace(/^%.*$/gm, "");
    const ansmt = raw.match(/\\ansmt\s*\{([^}]*)\}\s*\{([^}]*)\}\s*\{([^}]*)\}\s*\{([^}]*)\}\s*\{([^}]*)\}/);
    const ans = raw.match(/\\ans\{([A-E])\}/i);
    let stem = raw;
    const solIdx = stem.search(/\\begin\{solution\}/);
    if (solIdx >= 0) stem = stem.slice(0, solIdx);
    if (ansmt) stem = stem.slice(0, ansmt.index);
    stem = stem
      .replace(/\\begin\{[^}]+\}|\\end\{[^}]+\}/g, "")
      .replace(/\\(?:includegraphics|input|edit\w*)\b[^\n]*/g, "")
      .replace(/\n{3,}/g, "\n\n")
      .trim();
    const choices = ansmt
      ? [ansmt[1], ansmt[2], ansmt[3], ansmt[4], ansmt[5]].map((c) => c.trim())
      : null;
    const answer = ans ? ans[1].toUpperCase() : null;
    let solution = "";
    const solM = raw.match(/\\begin\{solution\}([\s\S]*?)\\end\{solution\}/);
    if (solM) solution = cleanLatex(solM[1].replace(/\\ans\{([A-E])\}/gi, "($1)"));
    if (!stem || !choices || !answer) continue;
    const id = makeId({ year: 2024, problemNumber, fall: false, practice: false });
    byId.set(id, {
      id,
      year: 2024,
      problemNumber,
      fall: false,
      practice: false,
      stem: cleanLatex(stem),
      choices: choices.map((c) => (/[\\^_{}]/.test(c) && !c.includes("$") ? `$${c}$` : c)),
      answer,
      solution: solution || `The correct answer is (${answer}).`,
    });
    n += 1;
  }
  return n;
}

function main() {
  const jsonl = ensureAmc2kJsonl();
  const rows = readFileSync(jsonl, "utf8")
    .split("\n")
    .filter(Boolean)
    .map((l) => JSON.parse(l));

  /** @type {Map<string, any>} */
  const byId = new Map();
  let fromAmc2k = 0;
  for (const row of rows) {
    const meta = parseAoPSUrl(row.url);
    if (!meta) continue;
    const parsed = parseChoices(row.problem);
    if (!parsed) continue;
    const answer = extractAnswer(row.solution, null);
    if (!answer) continue;
    const id = makeId(meta);
    byId.set(id, {
      id,
      ...meta,
      stem: parsed.stem,
      choices: parsed.choices,
      answer,
      solution: cleanLatex(row.solution),
    });
    fromAmc2k += 1;
  }

  const fromDocx = loadDocx2020(byId);
  const fromTex = loadLatex2024(byId);

  const bank = [];
  for (const p of byId.values()) {
    if (!p.stem || !p.choices || p.choices.length !== 5 || !p.answer) continue;
    const { bucket, difficulty } = bucketFor(p.problemNumber);
    const topic = classifyTopic(p.stem, p.solution);
    bank.push({
      id: p.id,
      curriculum: "AMC 8",
      competition: "AMC8",
      topic,
      subtopic: `Problem ${p.problemNumber}`,
      year: p.year,
      examSource: p.practice
        ? `AMC 8 Practice ${p.year}`
        : p.fall
          ? `AMC 8 Fall ${p.year}`
          : `AMC 8 ${p.year}`,
      difficulty,
      amcYear: p.year,
      problemNumber: p.problemNumber,
      difficultyBucket: bucket,
      image: "none",
      questionText: p.stem,
      choices: p.choices,
      correctIndex: LETTERS.indexOf(p.answer),
      solution: p.solution || `The correct answer is (${p.answer}).`,
      tags: ["amc8", topic.toLowerCase().replace(/\s+&\s+/g, "-").replace(/\s+/g, "-"), `problem-${p.problemNumber}`, difficulty.toLowerCase()],
    });
  }

  bank.sort((a, b) => b.year - a.year || a.problemNumber - b.problemNumber);
  const out = join(root, "src/data/questions-amc8.json");
  writeFileSync(out, JSON.stringify(bank, null, 1) + "\n");
  console.log({
    fromAmc2k,
    fromDocx,
    fromTex,
    kept: bank.length,
    years: [...new Set(bank.map((q) => q.year))].sort((a, b) => a - b),
  });
  console.log(`wrote ${out}`);
}

main();
