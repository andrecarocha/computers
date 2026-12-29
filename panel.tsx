import type {
  PanelComputerResourceReading,
  PanelComputerResources,
  PanelProps,
} from "@infinitary/contracts";
import { Empty, Row } from "@infinitary/ui";
import { useEffect, useState } from "react";

// Status, CPU, RAM and disk for each computer the app knows: the one it runs on
// and every paired one. All of it comes from the app's computers.resources read.
// A figure the app does not have is shown as unknown, never as zero.

type Tone = "ok" | "warn" | "danger" | "idle";
type Level = "ok" | "warn" | "danger";
type FreshReading = Extract<PanelComputerResourceReading, { status: "fresh" }>;
type Disk = NonNullable<FreshReading["disks"]>[number];

const GB = 1024 ** 3;

function gb(bytes: number): string {
  const n = bytes / GB;
  if (n >= 10) return `${Math.round(n)} GB`;
  return `${n.toFixed(1)} GB`;
}

const UNKNOWN_WORDS: Record<Extract<PanelComputerResourceReading, { status: "unknown" }>["reason"], string> = {
  missing: "no reading yet",
  stale: "stale",
  "out-of-reach": "out of reach",
  unsupported: "not reported",
  unavailable: "unavailable",
  invalid: "unreadable",
  timeout: "timed out",
};

type Meter = {
  label: string;
  percent: number | null;
  detail: string;
  level: Level;
  note?: string;
};

type Computer = {
  key: string;
  label: string;
  tone: Tone;
  word: string;
  meters: Meter[];
};

function usedShare(disk: Disk): number {
  return (1 - disk.freeBytes / disk.totalBytes) * 100;
}

function diskLevel(disk: Disk): Level {
  const pct = usedShare(disk);
  if (pct >= 95 || disk.freeBytes < 5 * GB) return "danger";
  if (pct >= 90 || disk.freeBytes < 20 * GB) return "warn";
  return "ok";
}

const RANK: Record<Level, number> = { danger: 0, warn: 1, ok: 2 };

// A computer may report several disks and has one line, so the line shows the
// one in most trouble, then the fullest; resting on it names them all.
function diskMeter(disks: Disk[] | undefined): Meter {
  const known = (disks ?? [])
    .filter((d) => d.totalBytes > 0)
    .sort((a, b) => RANK[diskLevel(a)] - RANK[diskLevel(b)] || usedShare(b) - usedShare(a));
  const worst = known[0];
  if (!worst) return { label: "Disk", percent: null, detail: "not reported", level: "ok" };
  return {
    label: "Disk",
    percent: usedShare(worst),
    detail: `${gb(worst.freeBytes)} free`,
    level: diskLevel(worst),
    note: known
      .map((d) => `${d.name}: ${gb(d.totalBytes - d.freeBytes)} used of ${gb(d.totalBytes)}`)
      .join("\n"),
  };
}

function describe(entry: PanelComputerResources["computers"][number]): Computer {
  const key = entry.computerId ?? "home";
  const reading = entry.reading;

  if (reading.status !== "fresh") {
    const word = UNKNOWN_WORDS[reading.reason] ?? "unavailable";
    const tone: Tone = reading.reason === "out-of-reach" || reading.reason === "stale" ? "warn" : "idle";
    return {
      key,
      label: entry.label,
      tone,
      word,
      meters: [
        { label: "CPU", percent: null, detail: "", level: "ok" },
        { label: "RAM", percent: null, detail: "", level: "ok" },
        { label: "Disk", percent: null, detail: "", level: "ok" },
      ],
    };
  }

  const { cpu, memory } = reading.observation;
  const cpuPct = Math.max(0, Math.min(100, (1 - cpu.idleFraction) * 100));
  const used = reading.memoryUsedBytes;
  const ramPct = typeof used === "number" && memory.totalBytes > 0 ? (used / memory.totalBytes) * 100 : null;
  const pressure = memory.memoryPressure;

  let ramLevel: Level = "ok";
  if (pressure === "critical" || (ramPct !== null && ramPct >= 95)) ramLevel = "danger";
  else if (pressure === "warning" || (ramPct !== null && ramPct >= 90)) ramLevel = "warn";

  const cpuMeter: Meter = {
    label: "CPU",
    percent: cpuPct,
    detail: `${cpu.logicalCpus} CPUs`,
    level: "ok",
  };
  const ramMeter: Meter = {
    label: "RAM",
    percent: ramPct,
    detail:
      typeof used === "number"
        ? `${gb(memory.totalBytes - used)} free`
        : `${gb(memory.totalBytes)} total`,
    level: ramLevel,
    note: typeof used === "number" ? `${gb(used)} used of ${gb(memory.totalBytes)}` : undefined,
  };

  const diskLine = diskMeter(reading.disks);

  // The overall word: the worst real problem first, then a busy CPU, then ok.
  const dLevel = diskLine.level;
  let tone: Tone = "ok";
  let word = "ok";
  if (ramLevel === "danger" || dLevel === "danger") {
    tone = "danger";
    word = dLevel === "danger" ? "low disk" : pressure === "critical" ? "memory pressure" : "low memory";
  } else if (ramLevel === "warn" || dLevel === "warn") {
    tone = "warn";
    word = dLevel === "warn" ? "low disk" : pressure === "warning" ? "memory pressure" : "low memory";
  } else if (cpuPct >= 90) {
    word = "busy";
  }

  return { key, label: entry.label, tone, word, meters: [cpuMeter, ramMeter, diskLine] };
}

const FILL: Record<Level, string> = {
  ok: "var(--fg-3)",
  warn: "var(--warn)",
  danger: "var(--danger)",
};

function MeterLine({ meter }: { meter: Meter }) {
  const known = meter.percent !== null;
  const pct = known ? Math.round(meter.percent as number) : 0;
  const color = meter.level === "ok" ? "var(--fg-1)" : FILL[meter.level];
  const spoken = known
    ? `${meter.label} ${pct}% used, ${meter.detail}`
    : `${meter.label} unknown${meter.detail ? `, ${meter.detail}` : ""}`;
  return (
    <div
      role="meter"
      aria-label={meter.label}
      aria-valuemin={0}
      aria-valuemax={100}
      aria-valuenow={known ? pct : undefined}
      aria-valuetext={spoken}
      title={meter.note}
      style={{
        display: "grid",
        // Fixed side columns, so the bars and numbers line up from row to row and computer to computer.
        gridTemplateColumns: "36px minmax(40px, 1fr) 36px 86px",
        alignItems: "center",
        columnGap: "var(--space-2)",
        minHeight: 18,
      }}
    >
      <span
        style={{
          fontSize: "var(--text-xs)",
          letterSpacing: "var(--tracking-label)",
          textTransform: "uppercase",
          color: "var(--fg-3)",
        }}
      >
        {meter.label}
      </span>
      <span
        style={{
          position: "relative",
          display: "block",
          height: 3,
          borderRadius: "var(--radius-xs)",
          background: "var(--bg-3)",
          overflow: "hidden",
        }}
      >
        {known && (
          <span
            style={{
              position: "absolute",
              left: 0,
              top: 0,
              bottom: 0,
              width: `${Math.max(0, Math.min(100, meter.percent as number))}%`,
              borderRadius: "var(--radius-xs)",
              background: FILL[meter.level],
            }}
          />
        )}
      </span>
      <span
        style={{
          fontFamily: "var(--font-mono)",
          fontSize: "var(--text-sm)",
          color: known ? color : "var(--fg-3)",
          textAlign: "right",
          whiteSpace: "nowrap",
        }}
      >
        {known ? `${pct}%` : "–"}
      </span>
      <span
        style={{
          fontFamily: "var(--font-mono)",
          fontSize: "var(--text-xs)",
          color: "var(--fg-3)",
          textAlign: "right",
          whiteSpace: "nowrap",
          overflow: "hidden",
          textOverflow: "ellipsis",
        }}
      >
        {meter.detail}
      </span>
    </div>
  );
}

export default function Panel({ reads, rail }: PanelProps) {
  const [resources, setResources] = useState<PanelComputerResources | null>(null);

  useEffect(() => reads.subscribe("computers.resources", (value) => setResources(value)), [reads]);

  const computers = (resources?.computers ?? []).map(describe);

  // Collapsed, the header says how many computers sit in each state, the problems first and strong.
  const summaryKey = computers.map((c) => `${c.tone}:${c.word}`).join("|");
  useEffect(() => {
    if (computers.length === 0) {
      rail?.summarize(null);
      return;
    }
    const counts = new Map<string, { n: number; strong: boolean; rank: number }>();
    for (const c of computers) {
      const rank = c.tone === "danger" ? 0 : c.tone === "warn" ? 1 : c.tone === "idle" ? 2 : 3;
      const prev = counts.get(c.word);
      counts.set(c.word, {
        n: (prev?.n ?? 0) + 1,
        strong: c.tone === "danger" || c.tone === "warn",
        rank: Math.min(prev?.rank ?? rank, rank),
      });
    }
    const parts = [...counts.entries()]
      .sort((a, b) => a[1].rank - b[1].rank)
      .slice(0, 3)
      .map(([word, v]) => ({ text: `${v.n} ${word}`, strong: v.strong }));
    rail?.summarize(parts);
  }, [summaryKey, rail]);

  if (computers.length === 0) {
    return <Empty>No computer readings yet</Empty>;
  }

  return (
    <div style={{ display: "flex", flexDirection: "column", gap: "var(--space-3)" }}>
      {computers.map((c) => (
        <div key={c.key} style={{ display: "flex", flexDirection: "column", gap: "var(--space-1)" }}>
          <Row title={c.label} tone={c.tone} toneLabel={c.word} trailing={c.word} />
          <div
            style={{
              display: "flex",
              flexDirection: "column",
              gap: 2,
              // Under the row's title: its 6px padding, 6px dot and 8px gap.
              paddingLeft: 20,
              paddingRight: 6,
            }}
          >
            {c.meters.map((m) => (
              <MeterLine key={m.label} meter={m} />
            ))}
          </div>
        </div>
      ))}
    </div>
  );
}
