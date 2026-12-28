//! Moves input to a level the model handles well, and restores its level afterwards.
//!
//! The model's level tracking stays on a shout for seconds, and treats quieter speech after it as
//! noise. It also silences speech below about -47 dBFS even with no shout before it.

/// About -38 dBFS RMS. Tried at -26, -32 and -38: lower recovered fastest and kept shouts closest.
const TARGET_RMS: f32 = 0.0125;
const RELEASE_SECS: f32 = 0.15;
/// A tap or keypress is too short to move the gain. With an instant attack it ducked the gain 20 dB,
/// and `restore` then lifted the model's leftover fan noise by as much, heard as a buzz after each tap.
const ATTACK_SECS: f32 = 0.1;
/// +12 dB. Measured: this keeps a voice down to about -52 dBFS, and x16 left far more room noise.
const MAX_BOOST: f32 = 4.0;

pub struct Leveler {
    target: f32,
    release: f32,
    attack: f32,
    envelope: f32,
    last_gain: f32,
    /// Gains waiting for their samples to come out of the model.
    gains: Vec<f32>,
    write: usize,
    read: usize,
}

impl Leveler {
    pub fn new(rate: u32, hop: usize, delay: usize) -> Self {
        Self {
            target: TARGET_RMS,
            release: (-(hop as f32) / (RELEASE_SECS * rate as f32)).exp(),
            attack: (-(hop as f32) / (ATTACK_SECS * rate as f32)).exp(),
            envelope: 0.0,
            last_gain: MAX_BOOST,
            gains: vec![MAX_BOOST; delay + hop],
            write: delay,
            read: 0,
        }
    }

    /// Writes `input` to `output` at the model's level. The gain ramps across the frame, so it adds
    /// no steps.
    pub fn duck(&mut self, input: &[f32], output: &mut [f32]) {
        let power = input.iter().map(|s| s * s).sum::<f32>() / input.len().max(1) as f32;
        let level = power.sqrt();
        // Rises over ATTACK_SECS, falls over RELEASE_SECS but never below the current frame.
        self.envelope = if level > self.envelope {
            level + (self.envelope - level) * self.attack
        } else {
            level.max(self.envelope * self.release)
        };
        let gain = (self.target / self.envelope.max(f32::MIN_POSITIVE)).min(MAX_BOOST);
        let start = self.last_gain;
        for (i, (o, &s)) in output.iter_mut().zip(input).enumerate() {
            let g = start + (gain - start) * (i + 1) as f32 / input.len() as f32;
            *o = s * g;
            self.gains[self.write] = g;
            self.write = (self.write + 1) % self.gains.len();
        }
        self.last_gain = gain;
    }

    /// Undoes `duck` on the model's output, using the gains of the samples coming out now.
    pub fn restore(&mut self, output: &mut [f32]) {
        for o in output.iter_mut() {
            *o /= self.gains[self.read];
            self.read = (self.read + 1) % self.gains.len();
        }
    }
}

#[cfg(test)]
mod tests {
    use super::*;

    const HOP: usize = 480;
    const DELAY: usize = 1440;

    /// A delay line in place of the model, so `restore` must line up to get the input back.
    fn through(input: &[f32]) -> (Vec<f32>, Vec<f32>) {
        let mut leveler = Leveler::new(48_000, HOP, DELAY);
        let mut line = vec![0.0; DELAY];
        let (mut ducked, mut restored) = (Vec::new(), Vec::new());
        let mut low = [0.0; HOP];
        for frame in input.chunks_exact(HOP) {
            leveler.duck(frame, &mut low);
            ducked.extend_from_slice(&low);
            line.extend_from_slice(&low);
            let mut out: Vec<f32> = line.drain(..HOP).collect();
            leveler.restore(&mut out);
            restored.extend_from_slice(&out);
        }
        (ducked, restored)
    }

    fn sine(len: usize, amp: f32) -> Vec<f32> {
        (0..len).map(|i| amp * (i as f32 * 0.05).sin()).collect()
    }

    fn rms(s: &[f32]) -> f32 {
        (s.iter().map(|x| x * x).sum::<f32>() / s.len() as f32).sqrt()
    }

    #[test]
    fn quiet_input_is_boosted_by_the_limit_and_restored() {
        let input = sine(HOP * 40, 0.001);
        let (boosted, restored) = through(&input);
        for (b, i) in boosted.iter().zip(&input) {
            assert!((b - i * MAX_BOOST).abs() < 1e-6);
        }
        for (r, i) in restored[DELAY..].iter().zip(&input) {
            assert!((r - i).abs() < 1e-6);
        }
    }

    #[test]
    fn loud_input_reaches_the_model_at_the_target() {
        let (ducked, _) = through(&sine(HOP * 40, 0.8));
        let level = rms(&ducked[HOP * 30..]);
        assert!((level - TARGET_RMS).abs() < 0.001, "reached the model at {level}");
    }

    #[test]
    fn restoring_returns_the_input_exactly_in_time() {
        // Quiet, then loud, then quiet: every gain change has to line up with its own sample.
        let mut input = sine(HOP * 20, 0.01);
        input.extend(sine(HOP * 20, 0.9));
        input.extend(sine(HOP * 40, 0.01));
        let (_, restored) = through(&input);
        for (i, (got, want)) in restored[DELAY..].iter().zip(&input).enumerate() {
            assert!((got - want).abs() < 1e-4, "sample {i}: got {got}, want {want}");
        }
    }

    #[test]
    fn gain_recovers_after_a_loud_part() {
        let mut input = sine(HOP * 40, 0.9);
        input.extend(sine(HOP * 100, 0.01));
        let (ducked, _) = through(&input);
        // 0.01 peak is under the target, so it ends up boosted, not still held down by the shout.
        let tail = &ducked[HOP * 130..];
        assert!(rms(tail) > rms(&sine(HOP * 10, 0.01)), "still ducked at {}", rms(tail));
    }

    #[test]
    fn a_short_tap_barely_moves_the_gain() {
        let mut input = sine(HOP * 20, 0.001);
        input.extend(sine(HOP, 0.1));
        input.extend(sine(HOP * 20, 0.001));
        let (ducked, _) = through(&input);
        // 30 ms after a 10 ms tap the quiet part is still boosted. An instant attack left it at 0.2x.
        let after = &ducked[HOP * 24..HOP * 25];
        assert!(rms(after) > rms(&sine(HOP, 0.001)) * 1.5, "ducked to {}", rms(after));
    }

    #[test]
    fn silence_gives_no_bad_numbers() {
        let (ducked, restored) = through(&vec![0.0; HOP * 10]);
        assert!(ducked.iter().chain(&restored).all(|s| *s == 0.0));
    }
}
