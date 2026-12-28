//! Noise reduction for the microphone in calls. `src/renderer/public/noise-worklet.js` runs it.
//! The chain (low cut, leveler, DeepFilterNet3) is Quell's; `highpass.rs` and `leveler.rs` are copies
//! of the files in `quell/app/crates/quell-engine`.

mod highpass;
mod leveler;

use deep_filter_rt::tract::{DfParams, DfTract, RuntimeParams};
use highpass::HighPass;
use leveler::Leveler;
use ndarray::{ArrayView2, ArrayViewMut2};

const RATE: u32 = 48_000;
/// 10 ms, the only size the model takes.
const FRAME: usize = 480;

pub struct Cleaner {
    model: DfTract,
    low_cut: HighPass,
    leveler: Leveler,
    samples: [f32; FRAME],
}

impl Cleaner {
    fn new() -> Option<Self> {
        let model = DfTract::new(DfParams::default(), &RuntimeParams::default()).ok()?;
        if model.hop_size != FRAME {
            return None;
        }
        let leveler = Leveler::new(RATE, FRAME, model.delay());
        Some(Self { model, low_cut: HighPass::new(RATE), leveler, samples: [0.0; FRAME] })
    }

    fn clean(&mut self) -> bool {
        self.low_cut.process(&mut self.samples);
        let mut ducked = [0.0; FRAME];
        self.leveler.duck(&self.samples, &mut ducked);
        let (Ok(noisy), Ok(clean)) = (
            ArrayView2::from_shape((1, FRAME), &ducked[..]),
            ArrayViewMut2::from_shape((1, FRAME), &mut self.samples[..]),
        ) else {
            return false;
        };
        let done = self.model.process(noisy, clean).is_ok();
        self.leveler.restore(&mut self.samples);
        done
    }
}

/// Null when the model does not load.
#[no_mangle]
pub extern "C" fn create() -> *mut Cleaner {
    Cleaner::new().map_or(std::ptr::null_mut(), |cleaner| Box::into_raw(Box::new(cleaner)))
}

/// Where `clean` reads and writes its 480 samples.
///
/// # Safety
/// `cleaner` must come from `create`.
#[no_mangle]
pub unsafe extern "C" fn samples(cleaner: *mut Cleaner) -> *mut f32 {
    (*cleaner).samples.as_mut_ptr()
}

/// Cleans the samples in place. False when it failed.
///
/// # Safety
/// `cleaner` must come from `create`.
#[no_mangle]
pub unsafe extern "C" fn clean(cleaner: *mut Cleaner) -> bool {
    (*cleaner).clean()
}

/// Only seeds hash maps here, so it need not be random.
#[cfg(target_arch = "wasm32")]
#[no_mangle]
unsafe extern "Rust" fn __getrandom_v03_custom(dest: *mut u8, len: usize) -> Result<(), getrandom::Error> {
    std::ptr::write_bytes(dest, 41, len);
    Ok(())
}

#[cfg(test)]
mod tests {
    use super::*;

    fn rms(samples: &[f32]) -> f32 {
        (samples.iter().map(|s| s * s).sum::<f32>() / samples.len() as f32).sqrt()
    }

    #[test]
    fn steady_noise_goes_away() {
        let mut cleaner = Cleaner::new().unwrap();
        let mut seed = 1u32;
        let (mut before, mut after) = (vec![], vec![]);
        for _ in 0..300 {
            for sample in &mut cleaner.samples {
                seed = seed.wrapping_mul(1_664_525).wrapping_add(1_013_904_223);
                *sample = (seed as f32 / u32::MAX as f32 - 0.5) * 0.05;
            }
            before.extend_from_slice(&cleaner.samples);
            assert!(cleaner.clean());
            after.extend_from_slice(&cleaner.samples);
        }
        let (before, after) = (rms(&before[96_000..]), rms(&after[96_000..]));
        assert!(after < before / 10.0, "from {before} to {after}");
    }
}
