renderHeader('scan');
if (!requireAuth()) { /* redirected to login */ }

const msgEl = document.getElementById('scan-msg');
let scanning = true;

function goToScannedUrl(decodedText) {
  if (!scanning) return;
  scanning = false;
  try {
    // The QR encodes a full URL like https://host/book.html?id=5&scanned=1
    const url = new URL(decodedText, window.location.origin);
    if (url.pathname.endsWith('book.html') && url.searchParams.get('id')) {
      showAlert(msgEl, 'Book recognized — opening…', 'success');
      setTimeout(() => { window.location.href = url.pathname + url.search; }, 400);
      return;
    }
  } catch (e) { /* not a URL, fall through */ }
  showAlert(msgEl, 'This QR code is not a recognized library book code.');
  scanning = true;
}

function onScanFailure() { /* ignore per-frame scan misses */ }

try {
  const html5QrCode = new Html5Qrcode('reader');
  Html5Qrcode.getCameras().then(cameras => {
    if (cameras && cameras.length) {
      html5QrCode.start(
        { facingMode: 'environment' },
        { fps: 10, qrbox: { width: 240, height: 240 } },
        goToScannedUrl,
        onScanFailure
      );
    } else {
      showAlert(msgEl, 'No camera found on this device — use manual entry below.', 'info');
    }
  }).catch(() => {
    showAlert(msgEl, 'Camera access was denied or unavailable — use manual entry below.', 'info');
  });
} catch (e) {
  showAlert(msgEl, 'Could not start the QR scanner — use manual entry below.', 'info');
}

document.getElementById('manual-go').addEventListener('click', () => {
  const id = document.getElementById('manual-id').value;
  if (id) window.location.href = `/book.html?id=${id}&scanned=1`;
});
