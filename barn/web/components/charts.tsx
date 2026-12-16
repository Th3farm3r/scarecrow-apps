// Charts, drawn on the server. Pointing at a place shows its value, without any
// script. Each has a table beside it, for the keyboard and for screen readers.

import { moment, percent, straw } from "@/lib/words";

const WIDTH = 880;
const HEIGHT = 240;
const LEFT = 46;
const RIGHT = 12;
const TOP = 14;
const BOTTOM = 28;
const INNER_WIDTH = WIDTH - LEFT - RIGHT;
const INNER_HEIGHT = HEIGHT - TOP - BOTTOM;

function Tip({ x, words }: { x: number; words: [string, string] }) {
  const width = 168;
  const left = Math.min(Math.max(x - width / 2, LEFT), WIDTH - RIGHT - width);
  return (
    <g className="tip">
      <rect x={left} y={TOP} width={width} height={42} rx={5} />
      <text x={left + 9} y={TOP + 17} className="tip-value">
        {words[0]}
      </text>
      <text x={left + 9} y={TOP + 33}>
        {words[1]}
      </text>
    </g>
  );
}

/** The largest miner's part over time. */
export function PartChart({ points }: { points: { time: number; part: number }[] }) {
  const first = points[0];
  const last = points.at(-1);
  if (!first || !last || points.length < 2) return null;
  const x = (time: number) =>
    LEFT + ((time - first.time) / (last.time - first.time)) * INNER_WIDTH;
  const y = (part: number) => TOP + (1 - part) * INNER_HEIGHT;
  const line = points
    .map(({ time, part }) => `${x(time).toFixed(1)},${y(part).toFixed(1)}`)
    .join(" ");
  const band = INNER_WIDTH / points.length;
  return (
    <div className="scroll">
      <svg
        className="chart"
        viewBox={`0 0 ${WIDTH} ${HEIGHT}`}
        role="img"
        aria-label={`The largest miner's part of the payout window, from ${percent(first.part)} on ${moment(first.time)} to ${percent(last.part)} on ${moment(last.time)}`}
      >
        {[0, 0.25, 0.5, 0.75, 1].map((part) => (
          <g key={part}>
            <line
              className="grid"
              x1={LEFT}
              x2={WIDTH - RIGHT}
              y1={y(part)}
              y2={y(part)}
            />
            <text className="axis" x={LEFT - 7} y={y(part) + 4} textAnchor="end">
              {part * 100}%
            </text>
          </g>
        ))}
        <polygon
          className="area"
          points={`${LEFT},${y(0)} ${line} ${WIDTH - RIGHT},${y(0)}`}
        />
        <polyline className="line" points={line} />
        <text className="axis" x={LEFT} y={HEIGHT - 8}>
          {moment(first.time)}
        </text>
        <text className="axis" x={WIDTH - RIGHT} y={HEIGHT - 8} textAnchor="end">
          {moment(last.time)}
        </text>
        {points.map(({ time, part }) => (
          <g key={time} className="place">
            <rect x={x(time) - band / 2} y={TOP} width={band} height={INNER_HEIGHT} />
            <line x1={x(time)} x2={x(time)} y1={TOP} y2={y(0)} />
            <circle cx={x(time)} cy={y(part)} r={4} />
            <Tip x={x(time)} words={[percent(part), moment(time)]} />
          </g>
        ))}
      </svg>
    </div>
  );
}

/** A round number at or above `value`, for the top of an axis. */
export function roundUp(value: number): number {
  const size = 10 ** Math.floor(Math.log10(value));
  return (
    [1, 2, 2.5, 5, 10].map((step) => step * size).find((top) => top >= value) ?? value
  );
}

/** Straw a day. The days come in order of time. */
export function IncomeChart({ days }: { days: { day: string; amount: string }[] }) {
  const values = days.map(({ amount }) => Number(amount) / 1e8);
  const most = Math.max(...values);
  if (days.length === 0 || most <= 0) return null;
  const top = roundUp(most);
  const y = (value: number) => TOP + (1 - value / top) * INNER_HEIGHT;
  const band = Math.min(64, INNER_WIDTH / days.length);
  const width = Math.min(28, Math.max(2, band - 2));
  const label = (value: number) =>
    value.toLocaleString("en-US", { maximumSignificantDigits: 3 });
  return (
    <div className="scroll">
      <svg
        className="chart"
        viewBox={`0 0 ${WIDTH} ${HEIGHT}`}
        role="img"
        aria-label={`Straw the treasury received each day, at most ${label(most)}`}
      >
        {[0, 0.5, 1].map((part) => (
          <g key={part}>
            <line
              className="grid"
              x1={LEFT}
              x2={WIDTH - RIGHT}
              y1={y(top * part)}
              y2={y(top * part)}
            />
            <text className="axis" x={LEFT - 7} y={y(top * part) + 4} textAnchor="end">
              {label(top * part)}
            </text>
          </g>
        ))}
        {days.map(({ day, amount }, index) => {
          const left = LEFT + index * band + (band - width) / 2;
          const value = values[index] ?? 0;
          return (
            <g key={day} className="place">
              <rect x={LEFT + index * band} y={TOP} width={band} height={INNER_HEIGHT} />
              <rect
                className="bar"
                x={left}
                y={y(value)}
                width={width}
                height={y(0) - y(value)}
              />
              <Tip
                x={left + width / 2}
                words={[`${straw(amount)} straw`, `${day} UTC`]}
              />
            </g>
          );
        })}
        <text className="axis" x={LEFT} y={HEIGHT - 8}>
          {days[0]?.day}
        </text>
        {days.length > 1 && (
          <text
            className="axis"
            x={LEFT + (days.length - 0.5) * band}
            y={HEIGHT - 8}
            textAnchor="middle"
          >
            {days.length > 3 ? days.at(-1)?.day : ""}
          </text>
        )}
      </svg>
    </div>
  );
}
