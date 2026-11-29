'use strict';
const { safeStorage } = require('electron');

const PREFIX = 'enc:v1:';

function encrypt(value) {
  const text = String(value ?? '');
  if (!text) return '';
  try {
    if (safeStorage.isEncryptionAvailable()) {
      return PREFIX + safeStorage.encryptString(text).toString('base64');
    }
  } catch {}
  return text;
}

function decrypt(value) {
  const text = String(value ?? '');
  if (!text.startsWith(PREFIX)) return text;
  try {
    return safeStorage.decryptString(Buffer.from(text.slice(PREFIX.length), 'base64'));
  } catch { return ''; }
}

function mask(value) {
  const text = String(value ?? '');
  if (!text) return '';
  if (text.length <= 8) return '*'.repeat(text.length);
  return text.slice(0, 4) + '…' + text.slice(-4);
}

module.exports = { encrypt, decrypt, mask };
