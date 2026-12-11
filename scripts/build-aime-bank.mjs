#!/usr/bin/env node
/**
 * Build AIME bank from Hugging Face datasets.
 *
 * Primary: di-zhang-fdu/AIME_1983_2024 (Question, Answer, Part I/II)
 * Optional enrichment: BitStarWalkin/AIME_1983_2024 (url + solution when present)
 *
 * Usage: node scripts/build-aime-bank.mjs
 * Writes: src/data/questions-aime.json
 */
import { existsSync, mkdirSync, readFileSync, writeFileSync } from "node:fs";
import { dirname, join } from "node:path";
import { fileURLToPath } from "node:url";

const root = join(dirname(fileURLToPath(import.meta.url)), "..");
const tmp = join(root, "scripts", "tmp-aime");
mkdirSync(tmp, { recursive: true });

const DI_ZHANG_URL =
  "https://huggingface.co/datasets/di-zhang-fdu/AIME_1983_2024/resolve/main/AIME_Dataset_1983_2024.csv";
const BITSTAR_URL =
  "https://huggingface.co/datasets/BitStarWalkin/AIME_1983_2024/resolve/main/AIME_1983_2024.jsonl";

async function download(url, dest) {
  if (existsSync(dest) && readFileSync(dest).byteLength > 1000) {
    console.log(`cached ${dest}`);
    return;
  }
  console.log(`downloading ${url}`);
  const res = await fetch(url, { redirect: "follow" });
  if (!res.ok) throw new Error(`Failed ${url}: ${res.status}`);
  writeFileSync(dest, Buffer.from(await res.arrayBuffer()));
  console.log(`  wrote ${dest}`);
}

function stripAsy(text) {
  return String(text ?? "")
    .replace(/\[asy\][\s\S]*?\[\/asy\]/gi, "")
    .replace(/```(?:asy|asymptote)[^\n]*\n[\s\S]*?```/gi, "")
    .replace(/\n{3,}/g, "\n\n")
    .trim();
}

function cleanLatex(text) {
  return stripAsy(text).replace(/\u00a0/g, " ").replace(/[ \t]+\n/g, "\n").trim();
}

function classifyTopic(stem) {
  const t = String(stem ?? "").toLowerCase();
  const scores = {
    Geometry: 0,
    "Number Theory": 0,
    "Counting & Probability": 0,
    Algebra: 0,
  };
  if (/\b(triangle|circle|square|polygon|sphere|cube|angle|area|volume|radius|coordinate|lattice)\b/.test(t) || /\\triangle|\\angle/.test(t))
    scores.Geometry += 4;
  if (/\b(prime|divisor|gcd|lcm|modulo|remainder|digit|integer|congruent)\b/.test(t) || /\\equiv|\\gcd/.test(t))
    scores["Number Theory"] += 4;
  if (/\b(probability|random|ways|permutation|combination|expected)\b/.test(t) || /\\binom/.test(t))
    scores["Counting & Probability"] += 5;
  if (/\b(polynomial|sequence|logarithm|complex|equation|function|matrix|determinant)\b/.test(t) || /\\log|\\sin|\\cos/.test(t))
    scores.Algebra += 3;
  const ranked = Object.entries(scores).sort((a, b) => b[1] - a[1] || a[0].localeCompare(b[0]));
  return ranked[0][1] === 0 ? "Algebra" : ranked[0][0];
}

function difficultyFor(n) {
  if (n <= 5) return "Easy";
  if (n <= 10) return "Medium";
  return "Hard";
}

function parseCsv(text) {
  const rows = [];
  let i = 0;
  let field = "";
  let row = [];
  let inQuotes = false;
  while (i < text.length) {
    const ch = text[i];
    if (inQuotes) {
      if (ch === '"') {
        if (text[i + 1] === '"') {
          field += '"';
          i += 2;
          continue;
        }
        inQuotes = false;
        i += 1;
        continue;
      }
      field += ch;
      i += 1;
      continue;
    }
    if (ch === '"') {
      inQuotes = true;
      i += 1;
      continue;
    }
    if (ch === ",") {
      row.push(field);
      field = "";
      i += 1;
      continue;
    }
    if (ch === "\n" || ch === "\r") {
      if (ch === "\r" && text[i + 1] === "\n") i += 1;
      row.push(field);
      if (row.some((c) => c.length)) rows.push(row);
      row = [];
      field = "";
      i += 1;
      continue;
    }
    field += ch;
    i += 1;
  }
  if (field.length || row.length) {
    row.push(field);
    if (row.some((c) => c.length)) rows.push(row);
  }
  if (!rows.length) return [];
  const header = rows[0].map((h) => h.trim());
  return rows.slice(1).map((cols) => {
    const obj = {};
    header.forEach((h, idx) => {
      obj[h] = cols[idx] ?? "";
    });
    return obj;
  });
}

function normalizeAnswer(ans) {
  const a = String(ans ?? "").trim();
  if (!a) return null;
  // AIME answers are integers 0–999; keep leading zeros stripped for grading value
  const m = a.match(/^0*(\d{1,3})$/);
  if (m) return m[1] === "" ? "0" : m[1];
  // occasional fractions / expressions — keep cleaned
  return a.replace(/\s+/g, "");
}

function makeId(year, part, num) {
  if (part === "I") return `aime-${year}i-${num}`;
  if (part === "II") return `aime-${year}ii-${num}`;
  return `aime-${year}-${num}`;
}

function examSource(year, part) {
  if (part === "I") return `AIME I ${year}`;
  if (part === "II") return `AIME II ${year}`;
  return `AIME ${year}`;
}

async function main() {
  const csvPath = join(tmp, "di-zhang.csv");
  const jsonlPath = join(tmp, "bitstar.jsonl");
  await download(DI_ZHANG_URL, csvPath);
  try {
    await download(BITSTAR_URL, jsonlPath);
  } catch (err) {
    console.warn("BitStar download skipped:", err.message);
  }

  const solByKey = new Map();
  if (existsSync(jsonlPath)) {
    for (const line of readFileSync(jsonlPath, "utf8").split("\n").filter(Boolean)) {
      try {
        const row = JSON.parse(line);
        const key = String(row.url || row.id || "").trim();
        if (key && row.solution) solByKey.set(key, cleanLatex(row.solution));
        if (key && row.answer) solByKey.set(`${key}::ans`, String(row.answer).trim());
      } catch {
        /* skip bad line */
      }
    }
  }

  const csvRows = parseCsv(readFileSync(csvPath, "utf8"));
  /** @type {Map<string, any>} */
  const byId = new Map();

  for (const row of csvRows) {
    const year = Number(row.Year);
    const problemNumber = Number(row["Problem Number"]);
    if (!Number.isFinite(year) || !Number.isFinite(problemNumber)) continue;
    if (problemNumber < 1 || problemNumber > 15) continue;
    const partRaw = String(row.Part || "").trim().toUpperCase();
    const part = partRaw === "I" || partRaw === "II" ? partRaw : null;
    const answer = normalizeAnswer(row.Answer);
    const stem = cleanLatex(row.Question);
    if (!stem || !answer) continue;

    const id = makeId(year, part, problemNumber);
    const legacyKey = `${year}-${problemNumber}`;
    const solution =
      solByKey.get(legacyKey) ||
      solByKey.get(id) ||
      ("The answer is $\\boxed{" + answer + "}$.");

    byId.set(id, {
      id,
      curriculum: "AIME",
      competition: "AIME",
      topic: classifyTopic(stem),
      subtopic: `Problem ${problemNumber}`,
      year,
      examSource: examSource(year, part),
      difficulty: difficultyFor(problemNumber),
      amcYear: year,
      amcVariant: part || undefined,
      problemNumber,
      image: "none",
      questionText: stem,
      // AIME is integer-answer (not MCQ)
      solution,
      answerValue: answer,
      tags: [
        "aime",
        part ? `aime-${part.toLowerCase()}` : "aime",
        `problem-${problemNumber}`,
        difficultyFor(problemNumber).toLowerCase(),
      ],
    });
  }

  const bank = [...byId.values()].map((q) => {
    const topicSlug = q.topic.toLowerCase().replace(/\s+&\s+/g, "-").replace(/\s+/g, "-");
    return {
      ...q,
      tags: Array.from(new Set([...(q.tags || []), topicSlug])),
    };
  });

  bank.sort((a, b) => {
    if (a.year !== b.year) return b.year - a.year;
    const av = a.amcVariant || "";
    const bv = b.amcVariant || "";
    if (av !== bv) return av.localeCompare(bv);
    return (a.problemNumber || 0) - (b.problemNumber || 0);
  });

  const out = join(root, "src/data/questions-aime.json");
  writeFileSync(out, JSON.stringify(bank, null, 1) + "\n");
  const byPart = {};
  for (const q of bank) {
    const k = q.amcVariant || "single";
    byPart[k] = (byPart[k] || 0) + 1;
  }
  console.log({
    kept: bank.length,
    byPart,
    years: [...new Set(bank.map((q) => q.year))].sort((a, b) => a - b),
  });
  console.log(`wrote ${out}`);
}

main().catch((err) => {
  console.error(err);
  process.exit(1);
});
