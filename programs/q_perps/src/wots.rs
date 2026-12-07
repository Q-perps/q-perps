//! Winternitz one-time signatures over SHA-256 (n = 32, w = 16, 67 chains).
//!
//! Chain step: `x -> sha256(x)`. Signing digit `d` of chain `i` reveals `H^d(sk_i)`; the verifier finishes the
//! chain with `15 - d` more hashes and gets `pk_i = H^15(sk_i)`. The public key is committed as
//! `pk_hash = sha256(pk_0 || ... || pk_66)`. Message digits are the 64 nibbles of a 32-byte message hash (high
//! nibble first), followed by 3 checksum nibbles of `sum(15 - d_i)` (big-endian). The checksum makes it impossible
//! to derive a signature for another message from one signature: some digit would have to go down.

use anchor_lang::prelude::*;
use solana_sha256_hasher::hashv;

use crate::constants::*;
use crate::errors::QPerpsError;
use crate::state::{PendingWithdraw, SigBuffer, WotsKey};

pub fn digits(msg: &[u8; 32]) -> [u8; WOTS_LEN] {
    let mut d = [0u8; WOTS_LEN];
    let mut csum: u32 = 0;
    for (i, b) in msg.iter().enumerate() {
        d[2 * i] = b >> 4;
        d[2 * i + 1] = b & 0x0f;
    }
    for x in d.iter().take(WOTS_LEN1) {
        csum += (WOTS_W - 1 - x) as u32;
    }
    d[64] = ((csum >> 8) & 0x0f) as u8;
    d[65] = ((csum >> 4) & 0x0f) as u8;
    d[66] = (csum & 0x0f) as u8;
    d
}

/// Completes every chain of `sig` in place and returns sha256 of the chain ends (the public key hash the
/// signature commits to). `sig` is the signature buffer; it is consumed by the caller afterwards.
pub fn recover_pk_hash_in_place(sig: &mut [u8; WOTS_SIG_LEN], msg: &[u8; 32]) -> [u8; 32] {
    let d = digits(msg);
    for (i, digit) in d.iter().enumerate() {
        let chunk: &mut [u8] = &mut sig[i * WOTS_N..(i + 1) * WOTS_N];
        for _ in *digit..(WOTS_W - 1) {
            let h = hashv(&[chunk]).to_bytes();
            chunk.copy_from_slice(&h);
        }
    }
    hashv(&[&sig[..]]).to_bytes()
}

/// sha256(domain || program_id || target || nonce || fields || expiry || next_pk_hash).
pub fn intent_hash(domain: &[u8], target: &Pubkey, nonce: u64, fields: &[&[u8]], expiry: i64, next: &[u8; 32]) -> [u8; 32] {
    let nonce_b = nonce.to_le_bytes();
    let exp_b = expiry.to_le_bytes();
    let mut parts: Vec<&[u8]> = Vec::with_capacity(6 + fields.len());
    parts.push(domain);
    parts.push(crate::ID.as_ref());
    parts.push(target.as_ref());
    parts.push(&nonce_b);
    parts.extend_from_slice(fields);
    parts.push(&exp_b);
    parts.push(next);
    hashv(&parts).to_bytes()
}

pub fn withdraw_intent(domain: &[u8], target: &Pubkey, nonce: u64, amount: u64, recipient: &Pubkey, expiry: i64, next: &[u8; 32]) -> [u8; 32] {
    intent_hash(domain, target, nonce, &[&amount.to_le_bytes(), recipient.as_ref()], expiry, next)
}

/// Returns whether the intent is still live. An expired intent is still verified and burns its key (rotates to
/// `next_pk_hash`) but has no other effect: a client that revealed (part of) a signature and never committed it
/// can retire that one-time key instead of signing a second message with it.
pub fn check_expiry(expiry: i64, now: i64) -> Result<bool> {
    require!(expiry <= now + MAX_INTENT_TTL, QPerpsError::ExpiryTooFar);
    Ok(expiry >= now)
}

/// Verifies the signature in `buffer` over `msg` against `key`, then rotates `key` to `next` and bumps the nonce.
/// The key is burned at the first valid use: a revealed one-time key can never verify a second intent, even if
/// the follow-up `execute` never lands.
pub fn verify_and_rotate(
    buffer: &AccountLoader<SigBuffer>,
    wots_owner: &Pubkey,
    key: &mut WotsKey,
    msg: &[u8; 32],
    next: [u8; 32],
) -> Result<()> {
    let mut buf = buffer.load_mut()?;
    require_keys_eq!(buf.wots_owner, *wots_owner, QPerpsError::BufferMismatch);
    let pk_hash = recover_pk_hash_in_place(&mut buf.sig, msg);
    require!(pk_hash == key.pk_hash, QPerpsError::InvalidSignature);
    key.pk_hash = next;
    key.nonce = key.nonce.checked_add(1).ok_or(QPerpsError::MathOverflow)?;
    Ok(())
}

pub fn set_pending(p: &mut PendingWithdraw, amount: u64, recipient: Pubkey, expiry: i64) {
    *p = PendingWithdraw { active: true, amount, recipient, expiry };
}
