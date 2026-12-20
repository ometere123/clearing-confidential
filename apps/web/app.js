import { obligationCommitmentPreimage } from '../../packages/privacy-core/src/commitment-format.mjs';

const form = document.querySelector('#commit-form');
const emptyState = document.querySelector('#empty-state');
const resultState = document.querySelector('#result-state');
const digestOutput = document.querySelector('#digest-output');
const saltOutput = document.querySelector('#salt-output');
let openingSalt;

function toHex(buffer) {
  return [...new Uint8Array(buffer)].map((byte) => byte.toString(16).padStart(2, '0')).join('');
}

function toBase64(bytes) {
  return btoa(String.fromCharCode(...bytes));
}

form.addEventListener('submit', async (event) => {
  event.preventDefault();
  if (!globalThis.crypto?.subtle || !globalThis.crypto?.getRandomValues) {
    alert('Secure browser cryptography is unavailable. Open this page from localhost or HTTPS.');
    return;
  }
  const fields = new FormData(form);
  const context = String(fields.get('context')).trim();
  const amount = String(fields.get('amount')).trim();
  if (!context || new TextEncoder().encode(context).length > 256 || !/^[0-9]+$/.test(amount)) {
    alert('Enter a context of at most 256 UTF-8 bytes and a non-negative integer amount in base units.');
    return;
  }
  const value = {
    amount,
    creditor: String(fields.get('creditor')).trim(),
    debtor: String(fields.get('debtor')).trim(),
    reference: String(fields.get('reference')).trim(),
  };
  openingSalt = crypto.getRandomValues(new Uint8Array(32));
  const preimage = obligationCommitmentPreimage(value, context, openingSalt);
  const hash = await crypto.subtle.digest('SHA-256', preimage);
  digestOutput.textContent = toHex(hash);
  saltOutput.textContent = toBase64(openingSalt);
  emptyState.hidden = true;
  resultState.hidden = false;
});

document.querySelector('#copy-digest').addEventListener('click', async () => {
  await navigator.clipboard.writeText(digestOutput.textContent);
  document.querySelector('#copy-digest').textContent = 'Copied';
});

document.querySelector('#clear-form').addEventListener('click', () => {
  for (const field of form.querySelectorAll('input')) field.value = '';
  openingSalt?.fill(0);
  openingSalt = undefined;
  digestOutput.textContent = '';
  saltOutput.textContent = '';
  document.querySelector('#copy-digest').textContent = 'Copy digest';
  document.querySelector('.opening').open = false;
  resultState.hidden = true;
  emptyState.hidden = false;
});
