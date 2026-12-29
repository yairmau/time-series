// node frequency/tests/filter-lab.test.mjs
// or deno run --allow-read frequency/tests/filter-lab.test.mjs
import { readFileSync } from "node:fs";
import "../filter-lab/engine.js";

const { temperature, julyProfile, stepExample, speech, spectrum } = globalThis.FilterLab;
const file = (name) => new URL("../" + name, import.meta.url);

function close(actual, expected, tolerance = 1e-7) {
  if (!(Math.abs(actual - expected) <= tolerance)) {
    throw Error(`Expected ${expected}, got ${actual}`);
  }
}

// Compare against rfft/irfft on the original (non-power-of-two) grid.
const rows = readFileSync(file("shani_temperature.csv"), "utf8").trim().split("\n").slice(1);
const temps = Float64Array.from(rows, (row) => Number(row.split(",")[1]));
const july = rows.flatMap((row, i) => row.slice(5, 7) === "07" ? [i] : []);
const shani = temperature(temps);
const mean = temps.reduce((sum, v) => sum + v, 0) / temps.length;
const variance = temps.reduce((sum, v) => sum + (v - mean) ** 2, 0) / temps.length;
close(shani.power.reduce((sum, v) => sum + v, 0), variance);
close(shani.power[shani.hours / 24], 9.221266273924165);
close(shani.filter("low", 1 / 26).kept[12345], 20.942498163764345);
const filtered = (type) => shani.filter(type, 0.005, 0.1).kept;
const low = filtered("low"), high = filtered("high");
const pass = filtered("band"), stop = filtered("stop");
close(low[0], 16.23084586);
close(stop[0], 16.97104106);
close(pass[12345], -0.36339091);
for (let i = 0; i < temps.length; ++i) {
  close(low[i] + high[i], temps[i]);
  close(pass[i] + stop[i], temps[i]);
}
close(julyProfile(temps, july).range, 11.773919753);
close(julyProfile(filtered("one"), july).range, 4.694460878);
close(julyProfile(filtered("three"), july).range, 2.875220796);

// Reference values from scipy.signal.butter and sosfiltfilt.
for (
  const [order, max] of [[1, 29.99999898], [2, 30.33530055], [3, 30.56056214], [4, 30.68111879], [
    8,
    30.83779865,
  ], [16, 30.91356499]]
) {
  const { smooth, sharp, gain } = stepExample(order);
  close(Math.max(...sharp), 30.91162694);
  close(Math.max(...smooth), max);
  close(gain[0], 1);
  close(gain[200], 0.5);
}

const wav = readFileSync(file("hummus2_warped.wav"));
const fs = wav.readUInt32LE(24);
close(fs, 48000);
const x = Float32Array.from(
  new Int16Array(wav.buffer, wav.byteOffset + 44, (wav.length - 44) / 2),
  (v) => v / 32768,
);
for (
  const [a, b, first, second] of [
    [300, 3000, 0.24766070, -0.01720529],
    [100, 5000, 0.21692036, 0.04028333],
    [50, 10000, 0.24599640, 0.05560936],
    [2000, 2050, -0.00463066, -0.01898839],
  ]
) {
  const { kept, removed } = speech(x, fs, a, b);
  close(kept[57034], first);
  close(kept[100000], second);
  for (let i = 0; i < x.length; ++i) close(kept[i] + removed[i], x[i]);
}
const tone = Float64Array.from({ length: 8192 }, (_, i) => Math.sin(2 * Math.PI * i / 16));
const power = spectrum(tone);
close(power.indexOf(Math.max(...power)), 4096 / 16);
console.log("Filtering lab checks passed.");
