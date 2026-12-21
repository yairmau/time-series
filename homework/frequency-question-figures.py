"""
Makes frequency-question-A.png, the figure of question 1 in part 8 of HW-frequency.qmd:
four series (A to D) and their spectra (1 to 4), shuffled.

Key: A-2 (seasonal-like modulation: side peaks), B-3 (red noise: hill at low frequencies),
     C-4 (pure cosine: a single peak), D-1 (clipped cosine, like the sun: many harmonics).

Run from this folder: python frequency-question-figures.py
"""
import numpy as np
import matplotlib.pyplot as plt
from scipy import signal

rng = np.random.default_rng(7)
dt = 1 / 24                          # hourly, in days
t = np.arange(0, 20, dt)             # 20 days

pure = 5 * np.cos(2 * np.pi * (t - 14 / 24))
sun = 8 * np.clip(np.cos(2 * np.pi * (t - 0.5)), 0, None)          # zero at night
modulated = (4 + 3 * np.cos(2 * np.pi * t / 10)) * np.cos(2 * np.pi * (t - 14 / 24))
red = signal.lfilter([1.0], [1.0, -0.98], rng.normal(size=len(t)))  # AR(1), phi = 0.98

series = {'A': modulated, 'B': red, 'C': pure, 'D': sun}
spectra_order = {'1': sun, '2': modulated, '3': red, '4': pure}


def spectrum(x, dt):
    x = np.asarray(x, dtype=float)
    N = len(x)
    F = np.fft.fft(x) / N
    xi = np.fft.fftfreq(N, dt)
    keep = xi > 0                    # the peak at xi = 0 is not shown
    return xi[keep], np.abs(F[keep])


plt.rcParams.update({'axes.spines.top': False, 'axes.spines.right': False, 'font.size': 11})
fig, axes = plt.subplots(4, 2, figsize=(12, 9), gridspec_kw={'width_ratios': [1.6, 1]})
for row, (label, x) in zip(axes[:, 0], series.items()):
    row.plot(t, x, color='black', lw=0.9)
    row.set(xlim=(0, 20), yticks=[])
    row.text(-0.04, 0.5, label, transform=row.transAxes, fontsize=16, fontweight='bold', ha='right', va='center')
axes[-1, 0].set_xlabel('time (days)')
for row, (label, x) in zip(axes[:, 1], spectra_order.items()):
    xi, F = spectrum(x, dt)
    row.plot(xi, F, color='black', lw=1)
    row.set(xlim=(0, 4.2), ylim=(0, None), yticks=[], xticks=range(5))
    row.text(-0.06, 0.5, label, transform=row.transAxes, fontsize=16, fontweight='bold', ha='right', va='center')
axes[-1, 1].set_xlabel(r'frequency $\xi$ (cycles/day)')
axes[0, 0].set_title('series')
axes[0, 1].set_title(r'spectra, $|F|$ (the peak at $\xi = 0$ is not shown)')
fig.tight_layout()
fig.savefig('frequency-question-A.png', dpi=150, bbox_inches='tight')
