//! Removes rumble below the voice before the model: desk thumps, mic taps, fan hum and plosive puffs.
//!
//! A bass-heavy mic (fsdzmic, 2026-11-16) put more energy below 150 Hz than in the voice. The model
//! passed it whenever speech opened its lowest band, and it fooled the Leveler's level reading.

use std::f32::consts::PI;

/// 80 Hz keeps the lowest male voices. Two Butterworth stages: 24 dB per octave.
const CUTOFF_HZ: f32 = 80.0;

#[derive(Default, Clone, Copy)]
struct Stage {
    b: [f32; 3],
    a: [f32; 2],
    x: [f32; 2],
    y: [f32; 2],
}

impl Stage {
    /// RBJ cookbook high-pass with Q = 1/sqrt(2).
    fn new(rate: u32) -> Self {
        let w = 2.0 * PI * CUTOFF_HZ / rate as f32;
        let alpha = w.sin() / 2.0_f32.sqrt();
        let (c, a0) = (w.cos(), 1.0 + alpha);
        let b0 = (1.0 + c) / 2.0 / a0;
        Self { b: [b0, -2.0 * b0, b0], a: [-2.0 * c / a0, (1.0 - alpha) / a0], ..Default::default() }
    }

    fn run(&mut self, s: f32) -> f32 {
        let y = self.b[0] * s + self.b[1] * self.x[0] + self.b[2] * self.x[1] - self.a[0] * self.y[0] - self.a[1] * self.y[1];
        self.x = [s, self.x[0]];
        self.y = [y, self.y[0]];
        y
    }
}

pub struct HighPass([Stage; 2]);

impl HighPass {
    pub fn new(rate: u32) -> Self {
        Self([Stage::new(rate); 2])
    }

    pub fn process(&mut self, samples: &mut [f32]) {
        for s in samples {
            let first = self.0[0].run(*s);
            *s = self.0[1].run(first);
        }
    }
}

#[cfg(test)]
mod tests {
    use super::*;

    fn gain_db(freq: f32) -> f32 {
        let mut hp = HighPass::new(48_000);
        let mut x: Vec<f32> = (0..48_000).map(|i| (2.0 * PI * freq * i as f32 / 48_000.0).sin()).collect();
        hp.process(&mut x);
        let rms = |s: &[f32]| (s.iter().map(|v| v * v).sum::<f32>() / s.len() as f32).sqrt();
        20.0 * (rms(&x[24_000..]) / std::f32::consts::FRAC_1_SQRT_2).log10()
    }

    #[test]
    fn rumble_drops_and_voice_passes() {
        assert!(gain_db(30.0) < -30.0, "30 Hz at {}", gain_db(30.0));
        assert!(gain_db(200.0) > -0.5, "200 Hz at {}", gain_db(200.0));
        assert!(gain_db(1000.0).abs() < 0.1);
    }
}
