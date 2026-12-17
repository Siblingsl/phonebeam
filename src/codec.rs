//! WebCodecs codec strings + base64 helpers.
//!
//! The capture crates hand out avcC / hvcC decoder configuration records; WebCodecs
//! (`VideoDecoder.configure`) wants the record as `description` and a codec string such as
//! `avc1.42E01F` (H.264) or `hvc1.1.6.L120.90` (HEVC, ISO/IEC 14496-15 Annex E).

use base64::Engine as _;

pub fn b64(bytes: &[u8]) -> String {
    base64::engine::general_purpose::STANDARD.encode(bytes)
}

/// `avc1.PPCCLL` from an AVCDecoderConfigurationRecord (avcC).
pub fn avc_codec_string(avcc: &[u8]) -> Option<String> {
    if avcc.len() < 4 || avcc[0] != 1 {
        return None;
    }
    Some(format!(
        "avc1.{:02X}{:02X}{:02X}",
        avcc[1], avcc[2], avcc[3]
    ))
}

/// `hvc1.<profile-space><profile-idc>.<compat>.<L|H><level>.<constraint bytes>` from an
/// HEVCDecoderConfigurationRecord (hvcC).
pub fn hevc_codec_string(hvcc: &[u8]) -> Option<String> {
    if hvcc.len() < 23 || hvcc[0] != 1 {
        return None;
    }
    let space = (hvcc[1] >> 6) & 0x03;
    let tier = (hvcc[1] >> 5) & 0x01;
    let profile_idc = hvcc[1] & 0x1f;
    // The registry wants the compatibility flags in reverse bit order.
    let compat = u32::from_be_bytes([hvcc[2], hvcc[3], hvcc[4], hvcc[5]]).reverse_bits();
    let level = hvcc[12];

    let mut s = String::from("hvc1.");
    match space {
        1 => s.push('A'),
        2 => s.push('B'),
        3 => s.push('C'),
        _ => {}
    }
    s.push_str(&profile_idc.to_string());
    s.push('.');
    s.push_str(&format!("{compat:X}"));
    s.push('.');
    s.push(if tier == 0 { 'L' } else { 'H' });
    s.push_str(&level.to_string());

    // general_constraint_indicator_flags: 6 bytes, trailing zero bytes omitted.
    let constraints = &hvcc[6..12];
    let mut len = constraints.len();
    while len > 0 && constraints[len - 1] == 0 {
        len -= 1;
    }
    for b in &constraints[..len] {
        s.push('.');
        s.push_str(&format!("{b:02X}"));
    }
    Some(s)
}

#[cfg(test)]
mod tests {
    use super::*;

    #[test]
    fn avc_string_from_avcc_header() {
        // avcC: configurationVersion=1, profile=0x42 (Baseline), compat=0xC0, level=0x1F (3.1)
        let avcc = [1u8, 0x42, 0xC0, 0x1F, 0xFF, 0xE1];
        assert_eq!(avc_codec_string(&avcc).as_deref(), Some("avc1.42C01F"));
    }

    #[test]
    fn hevc_string_basics() {
        // Main profile, compat flags 0x60000000, level 93 (3.1), constraint byte 0xB0
        let mut hvcc = vec![0u8; 23];
        hvcc[0] = 1;
        hvcc[1] = 0x01; // space 0, tier 0, profile_idc 1
        hvcc[2..6].copy_from_slice(&0x6000_0000u32.to_be_bytes());
        hvcc[6] = 0xB0;
        hvcc[12] = 93;
        assert_eq!(
            hevc_codec_string(&hvcc).as_deref(),
            Some("hvc1.1.6.L93.B0")
        );
    }
}