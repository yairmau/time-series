// The same sampling intervals, FFT masks and two-pass filters as in the notebooks.
(function (root) {
  "use strict";
  const pi = Math.PI;
  const zeros = (n) => new Float64Array(n);

  // In-place radix-2 FFT. Reuse twiddles while moving the cutoffs.
  function plan(n) {
    const cos = zeros(n / 2), sin = zeros(n / 2);
    for (let i = 0; i < n / 2; ++i) {
      cos[i] = Math.cos(2 * pi * i / n);
      sin[i] = Math.sin(2 * pi * i / n);
    }
    return (x, y, inverse = false) => {
      for (let i = 1, j = 0; i < n; ++i) {
        let bit = n >> 1;
        while (j & bit) {
          j ^= bit;
          bit >>= 1;
        }
        j ^= bit;
        if (i < j) {
          const a = x[i], b = y[i];
          x[i] = x[j];
          y[i] = y[j];
          x[j] = a;
          y[j] = b;
        }
      }
      for (let half = 1; half < n; half *= 2) {
        const stride = n / (2 * half);
        for (let j = 0; j < n; j += 2 * half) {
          for (let i = j, k = 0; i < j + half; ++i, k += stride) {
            const c = cos[k], s = inverse ? sin[k] : -sin[k], p = i + half;
            const a = x[p] * c - y[p] * s, b = x[p] * s + y[p] * c;
            x[p] = x[i] - a;
            y[p] = y[i] - b;
            x[i] += a;
            y[i] += b;
          }
        }
      }
      if (inverse) {
        for (let i = 0; i < n; ++i) {
          x[i] /= n;
          y[i] /= n;
        }
      }
    };
  }

  // Bluestein's algorithm preserves the exact FFT grid for the 92,052 Shani
  // observations. Only the internal convolution is padded to a power of two.
  function transform(n) {
    const m = 2 ** Math.ceil(Math.log2(2 * n - 1)), fft = plan(m);
    const cr = zeros(n), ci = zeros(n), kr = zeros(m), ki = zeros(m);
    const re = zeros(m), im = zeros(m);
    for (let i = 0; i < n; ++i) {
      const phase = pi * (i * i % (2 * n)) / n;
      cr[i] = kr[i] = Math.cos(phase);
      ci[i] = ki[i] = Math.sin(phase);
      if (i) {
        kr[m - i] = kr[i];
        ki[m - i] = ki[i];
      }
    }
    fft(kr, ki);
    return (x, y) => {
      re.fill(0);
      im.fill(0);
      for (let i = 0; i < n; ++i) {
        re[i] = x[i] * cr[i] + y[i] * ci[i];
        im[i] = y[i] * cr[i] - x[i] * ci[i];
      }
      fft(re, im);
      for (let i = 0; i < m; ++i) {
        const a = re[i];
        re[i] = a * kr[i] - im[i] * ki[i];
        im[i] = a * ki[i] + im[i] * kr[i];
      }
      fft(re, im, true);
      for (let i = 0; i < n; ++i) {
        x[i] = re[i] * cr[i] + im[i] * ci[i];
        y[i] = im[i] * cr[i] - re[i] * ci[i];
      }
    };
  }

  function temperature(values) {
    const n = values.length, hours = 2 * n, fft = transform(n);
    const real = values.slice(), imag = zeros(n);
    fft(real, imag);
    const magnitude = zeros(n / 2 + 1);
    for (let i = 1; i < magnitude.length; ++i) magnitude[i] = Math.hypot(real[i], imag[i]) / n;
    const daily = Math.round(hours / 24), annual = Math.round(hours / (365.25 * 24));
    const peaks = [daily - annual, daily, daily + annual];
    function filter(type, low, high) {
      const kept = zeros(n), conjugate = zeros(n);
      for (let i = 0; i < n; ++i) {
        const bin = Math.min(i, n - i), f = bin / hours;
        const band = f > low && f < high;
        const pass = {
          low: f < low,
          high: f >= low,
          band,
          stop: !band,
          one: bin !== daily,
          three: !peaks.includes(bin),
        }[type];
        if (pass) {
          kept[i] = real[i] / n;
          conjugate[i] = -imag[i] / n;
        }
      }
      fft(kept, conjugate);
      return { kept, removed: values.map((v, i) => v - kept[i]) };
    }
    // One-sided power per bin. The mean is omitted, and the Nyquist bin
    // has no negative-frequency partner. The sum is the population variance.
    const power = magnitude.map((m, i) => m * m * (i === n / 2 ? 1 : 2));
    return { magnitude, power, hours, peaks, filter };
  }

  function julyProfile(values, indices) {
    const means = zeros(12);
    for (const i of indices) means[i % 12] += values[i] * 12 / indices.length;
    return { means, range: Math.max(...means) - Math.min(...means) };
  }

  // Each section is [b0, b1, b2, a1, a2], with a0 = 1.
  // Reproduce sosfiltfilt's odd extension and steady-state initialization.
  function forwardBackward(x, sections, order) {
    const pad = 3 * (order + 1), z = zeros(x.length + 2 * pad);
    z.set(x, pad);
    for (let i = 1; i <= pad; i++) {
      z[pad - i] = 2 * x[0] - x[i];
      z[pad + x.length - 1 + i] = 2 * x.at(-1) - x[x.length - 1 - i];
    }
    for (let pass = 0; pass < 2; pass++) {
      for (const [b0, b1, b2, a1, a2] of sections) {
        const steady = z[0] * (b0 + b1 + b2) / (1 + a1 + a2);
        let s1 = steady - b0 * z[0], s2 = b2 * z[0] - a2 * steady;
        for (let i = 0; i < z.length; i++) {
          const input = z[i], out = b0 * input + s1;
          s1 = b1 * input - a1 * out + s2;
          s2 = b2 * input - a2 * out;
          z[i] = out;
        }
      }
      z.reverse();
    }
    return z.slice(pad, pad + x.length);
  }

  function stepExample(order) {
    const n = 1024, fs = 0.5, cutoff = 0.005;
    const input = zeros(n).fill(20).fill(30, 256, 768);
    const sharp = input.slice(), imaginary = zeros(n), fft = plan(n);
    fft(sharp, imaginary);
    for (let i = 0; i < n; i++) {
      if (Math.min(i, n - i) * fs / n >= cutoff) sharp[i] = imaginary[i] = 0;
    }
    fft(sharp, imaginary, true);
    const k = Math.tan(pi * cutoff / fs), sections = [];
    if (order % 2) sections.push([k / (1 + k), k / (1 + k), 0, (k - 1) / (k + 1), 0]);
    for (let j = Math.floor(order / 2); j >= 1; j--) {
      const b = 2 * k * Math.sin((2 * j - 1) * pi / (2 * order));
      const d = 1 + b + k * k, g = k * k / d;
      sections.push([g, 2 * g, g, 2 * (k * k - 1) / d, (1 - b + k * k) / d]);
    }
    const smooth = forwardBackward(input, sections, order);
    // Forward and backward passes square the single-pass amplitude response.
    const gain = Float64Array.from(
      { length: 601 },
      (_, j) => 1 / (1 + (Math.tan(pi * j * cutoff / (200 * fs)) / k) ** (2 * order)),
    );
    return { input, sharp, smooth, gain, cutoff };
  }

  // Map the two conjugate pole pairs of an order-4 Butterworth prototype
  // to four digital band-pass sections. Normalize at the band center.
  function speech(x, fs, low, high) {
    if (!(0 < low && low < high && high < fs / 2)) throw Error("Invalid speech band");
    const l = Math.tan(pi * low / fs), h = Math.tan(pi * high / fs);
    const center = 2 * Math.atan(Math.sqrt(l * h)), sections = [];
    for (const angle of [5 * pi / 8, 7 * pi / 8]) {
      const a = (h - l) * Math.cos(angle) / 2, b = (h - l) * Math.sin(angle) / 2;
      // s = p ± sqrt(p² − l h), then z = (1 + s) / (1 − s)
      const c = a * a - b * b - l * h, d = 2 * a * b;
      const v = Math.sqrt((Math.hypot(c, d) - c) / 2), u = d / (2 * v);
      for (const sign of [-1, 1]) {
        const r = a + sign * u, i = b + sign * v, denom = (1 - r) ** 2 + i * i;
        const a1 = -2 * (1 - r * r - i * i) / denom, a2 = ((1 + r) ** 2 + i * i) / denom;
        const g = Math.hypot((1 + a2) * Math.cos(center) + a1, (1 - a2) * Math.sin(center)) /
          (2 * Math.sin(center));
        sections.push([g, 0, -g, a1, a2]);
      }
    }
    const kept = forwardBackward(x, sections, 8);
    return { kept, removed: x.map((v, i) => v - kept[i]) };
  }

  // Average windowed spectra across the phrase so quiet sounds remain visible.
  function spectrum(x) {
    const n = 4096, fft = plan(n), a = zeros(n), b = zeros(n), power = zeros(n / 2 + 1);
    const hann = a.map((_, i) => 0.5 - 0.5 * Math.cos(2 * pi * i / n));
    for (let start = 0; start + n <= x.length; start += n) {
      for (let i = 0; i < n; ++i) a[i] = x[start + i] * hann[i];
      b.fill(0);
      fft(a, b);
      for (let i = 0; i < power.length; ++i) power[i] += a[i] ** 2 + b[i] ** 2;
    }
    return power;
  }
  root.FilterLab = { temperature, julyProfile, stepExample, speech, spectrum };
})(globalThis);
