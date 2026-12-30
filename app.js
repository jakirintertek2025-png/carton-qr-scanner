const API_URL = "https://google.com";

// সেশন চেক (অটো-লগআউট বন্ধ রাখতে)
const currentUser = localStorage.getItem('intertek_user_id');
const currentRole = (localStorage.getItem('intertek_role') || 'employee').trim().toLowerCase();
const currentToken = localStorage.getItem('intertek_token');

if (!currentUser) {
  window.location.href = 'index.html';
}

// পেজ লোড হলে ইউজার ব্যাজ ও অ্যাডমিন প্যানেল সেট করা
window.addEventListener('DOMContentLoaded', () => {
  const userBadge = document.getElementById('userBadge');
  if (userBadge) {
    userBadge.innerHTML = `<span class="dot-yellow"></span> ${currentUser} (${currentRole.toUpperCase()})`;
  }

  // শুধুমাত্র Admin হলেই Create/Update Employee প্যানেল দেখাবে, অন্যদের জন্য মুছে যাবে
  const adminSection = document.getElementById('adminOnlySection');
  if (currentRole === 'admin') {
    if (adminSection) adminSection.style.display = 'grid';
    document.querySelectorAll('.admin-only').forEach(el => {
      if (el !== adminSection) el.style.display = 'block';
    });
  } else {
    if (adminSection) adminSection.remove();
    document.querySelectorAll('.admin-only').forEach(el => el.remove());
  }

  // All Scanner Records সবার জন্য লোড হবে
  loadScans();
});

function logoutUser() {
  localStorage.removeItem('intertek_user_id');
  localStorage.removeItem('intertek_role');
  localStorage.removeItem('intertek_token');
  window.location.href = 'index.html';
}

// ==========================================
// 1. IMPROVED CAMERA QR SCANNER
// ==========================================
let videoStream = null;
let scanning = false;
let pendingCartons = [];
let totalSavedCount = 0;

async function startCamera() {
  const video = document.getElementById('video');
  const placeholder = document.getElementById('cameraPlaceholder');
  const frame = document.getElementById('scannerFrame');
  const status = document.getElementById('scannerStatus');
  const btn = document.getElementById('startScanBtn');

  if (scanning) {
    stopCamera();
    return;
  }

  try {
    videoStream = await navigator.mediaDevices.getUserMedia({
      video: {
        facingMode: { ideal: "environment" },
        width: { ideal: 1280 },
        height: { ideal: 720 }
      },
      audio: false
    });

    video.srcObject = videoStream;
    video.setAttribute("playsinline", true);
    await video.play();

    if (placeholder) placeholder.style.display = 'none';
    video.style.display = 'block';
    if (frame) frame.style.display = 'block';
    scanning = true;
    btn.innerHTML = '<i class="fa-solid fa-stop"></i> Stop QR Scan';
    status.innerText = 'Scanning Active...';

    // যদি jsQR লোড না হয়ে থাকে তবে অটোমেটিক লোড করে নেবে
    if (typeof jsQR === 'undefined') {
      const s = document.createElement('script');
      s.src = 'https://jsdelivr.net';
      document.head.appendChild(s);
    }

    scanLoop();
  } catch (err) {
    status.innerText = 'Camera Error';
    alert('ক্যামেরা চালু করা যায়নি! ব্রাউজারে Camera Permission দিন।');
  }
}

function stopCamera() {
  scanning = false;
  if (videoStream) {
    videoStream.getTracks().forEach(track => track.stop());
    videoStream = null;
  }
  const video = document.getElementById('video');
  const placeholder = document.getElementById('cameraPlaceholder');
  const frame = document.getElementById('scannerFrame');
  if (video) video.style.display = 'none';
  if (frame) frame.style.display = 'none';
  if (placeholder) placeholder.style.display = 'block';
  document.getElementById('startScanBtn').innerHTML = '<i class="fa-solid fa-camera"></i> Start QR Scan';
  document.getElementById('scannerStatus').innerText = 'Stopped';
}

function playBeep() {
  try {
    const ctx = new (window.AudioContext || window.webkitAudioContext)();
    const osc = ctx.createOscillator();
    osc.type = "sine";
    osc.frequency.setValueAtTime(880, ctx.currentTime);
    osc.connect(ctx.destination);
    osc.start();
    osc.stop(ctx.currentTime + 0.12);
  } catch (e) {}
}

let lastScannedCode = "";
let lastScanTime = 0;

function onQrDetected(rawText) {
  const now = Date.now();
  if (rawText !== lastScannedCode || now - lastScanTime > 2000) {
    lastScannedCode = rawText;
    lastScanTime = now;
    playBeep();
    handleScannedData(rawText);
  }
}

async function scanLoop() {
  if (!scanning) return;
  const video = document.getElementById('video');
  const canvas = document.getElementById('canvas');

  if (video.readyState >= 2 && video.videoWidth > 0) {
    // ১. প্রথমে ব্রাউজারের বিল্ট-ইন দ্রুত BarcodeDetector চেষ্টা করবে
    if ('BarcodeDetector' in window) {
      try {
        const detector = new BarcodeDetector({ formats: ['qr_code'] });
        const barcodes = await detector.detect(video);
        if (barcodes.length > 0 && barcodes[0].rawValue) {
          onQrDetected(barcodes[0].rawValue);
        }
      } catch (e) {}
    }

    // ২. ব্যাকআপ হিসেবে jsQR দিয়ে স্ক্যান করবে
    if (typeof jsQR !== 'undefined') {
      const scale = Math.min(1, 640 / video.videoWidth);
      canvas.width = Math.floor(video.videoWidth * scale);
      canvas.height = Math.floor(video.videoHeight * scale);
      const ctx = canvas.getContext('2d', { willReadFrequently: true });
      ctx.drawImage(video, 0, 0, canvas.width, canvas.height);
      const imageData = ctx.getImageData(0, 0, canvas.width, canvas.height);
      const code = jsQR(imageData.data, imageData.width, imageData.height, { inversionAttempts: "attemptBoth" });
      if (code && code.data) {
        onQrDetected(code.data);
      }
    }
  }

  setTimeout(() => {
    if (scanning) requestAnimationFrame(scanLoop);
  }, 150);
}

function handleScannedData(rawText) {
  if (pendingCartons.length >= 200) {
    alert('সর্বোচ্চ ২০০টি কার্টন একসাথে জমা করা যাবে!');
    return;
  }

  let cartonObj = { cartonId: rawText.trim(), department: '-', entryDate: '-', disposalDate: '-', description: '-' };

  try {
    const parsed = JSON.parse(rawText);
    cartonObj = {
      cartonId: parsed.cartonId || parsed.cartonNo || parsed['CARTON NO'] || rawText,
      department: parsed.department || parsed.Department || '-',
      entryDate: parsed.entryDate || parsed['Entry Date'] || '-',
      disposalDate: parsed.disposalDate || parsed['Disposal Date'] || '-',
      description: parsed.description || parsed.Description || '-'
    };
  } catch (e) {
    const lines = rawText.split(/\r?\n|\||;/);
    lines.forEach(line => {
      const [k, ...v] = line.split(':');
      const val = v.join(':').trim();
      if (!val) return;
      const key = k.trim().toLowerCase();
      if (key.includes('carton')) cartonObj.cartonId = val;
      else if (key.includes('dept') || key.includes('department')) cartonObj.department = val;
      else if (key.includes('entry')) cartonObj.entryDate = val;
      else if (key.includes('disposal')) cartonObj.disposalDate = val;
      else if (key.includes('desc')) cartonObj.description = val;
    });
  }

  if (pendingCartons.some(item => item.cartonId === cartonObj.cartonId)) {
    document.getElementById('scannerStatus').innerText = `Duplicate: ${cartonObj.cartonId}`;
    return;
  }

  pendingCartons.push(cartonObj);
  document.getElementById('scannerStatus').innerText = `Added: ${cartonObj.cartonId}`;
  renderPendingTable();
}

function renderPendingTable() {
  const tbody = document.getElementById('pendingTableBody');
  document.getElementById('pendingCount').innerText = `Pending: ${pendingCartons.length} / 200`;

  if (pendingCartons.length === 0) {
    tbody.innerHTML = '<tr><td colspan="6" style="text-align:center; color:#64748B;">No pending cartons scanned yet</td></tr>';
    return;
  }

  tbody.innerHTML = pendingCartons.map((item, idx) => `
    <tr>
      <td><strong>${item.cartonId}</strong></td>
      <td>${item.department}</td>
      <td>${item.entryDate}</td>
      <td>${item.disposalDate}</td>
      <td>${item.description}</td>
      <td><button class="btn-outline" style="padding:3px 8px; color:#dc2626;" onclick="removePending(${idx})">Remove</button></td>
    </tr>
  `).join('');
}

function removePending(index) {
  pendingCartons.splice(index, 1);
  renderPendingTable();
}

function clearPending() {
  pendingCartons = [];
  renderPendingTable();
}

// ==========================================
// 2. SUBMIT BATCH TO GOOGLE SHEET
// ==========================================
function submitBatch() {
  if (pendingCartons.length === 0) {
    alert('আগে কমপক্ষে ১টি কার্টন স্ক্যান করুন!');
    return;
  }

  const rack = document.getElementById('rackInput').value.trim();
  const row = document.getElementById('rowInput').value.trim();
  const store = document.getElementById('storeInput').value.trim();
  const floor = document.getElementById('floorInput').value.trim();

  if (!rack || !row || !store || !floor) {
    alert('অনুগ্রহ করে Rack, Row, Store এবং Floor পূরণ করুন!');
    return;
  }

  const records = pendingCartons.map(c => ({
    ...c,
    rack,
    row,
    store,
    floor,
    scannedBy: currentUser,
    timestamp: new Date().toLocaleString()
  }));

  document.getElementById('action').value = 'saveScans';
  document.getElementById('formID').value = currentUser;
  document.getElementById('token').value = currentToken;
  document.getElementById('payload').value = JSON.stringify(records);
  document.getElementById('apiForm').submit();

  totalSavedCount += pendingCartons.length;
  document.getElementById('savedCountBadge').innerText = `Successfully Saved Cartons: ${totalSavedCount}`;
  document.getElementById('batchStatus').innerText = `${pendingCartons.length}টি কার্টন Google Sheet-এ সাবমিট করা হয়েছে!`;

  pendingCartons = [];
  renderPendingTable();
  setTimeout(loadScans, 1500);
}

// ==========================================
// 3. LOAD RECORDS, COPY & EXCEL EXPORT
// ==========================================
let allRecords = [];
async function loadScans() {
const statusEl = document.getElementById('scanStatus');
const tbody = document.getElementById('recordsTableBody');
statusEl.innerText = 'Loading records...';
try {
const res = await fetch(${API_URL}?action=getScans&employeeId=${encodeURIComponent(currentUser)}&token=${encodeURIComponent(currentToken)});
const data = await res.json();
allRecords = Array.isArray(data) ? data : (data.records || data.data || []);
if (allRecords.length === 0) {
tbody.innerHTML = 'No records found';
statusEl.innerText = 'Total records: 0';
return;
}
tbody.innerHTML = allRecords.map(r => `
${r.cartonId || r['Carton Number'] || r['Carton ID'] || ''}
${r.department || r['Department'] || ''}${r.entryDate || r['Entry Date'] || ''}${r.disposalDate || r['Disposal Date'] || ''}${r.description || r['Description'] || ''}${r.rack || r['Rack Number'] || r['Rack'] || ''}${r.row || r['Row'] || ''}${r.store || r['Store Name'] || r['Store'] || ''}${r.floor || r['Floor'] || ''}${r.scannedBy || r['Scanned By'] || ''}${r.timestamp || r['Scan Time'] || r['Timestamp'] || ''}).join(''); statusEl.innerText = Total records: ${allRecords.length}`;
} catch (err) {
statusEl.innerText = 'Ready';
}
}
function copyAllScans() {
const table = document.getElementById('recordsTable');
navigator.clipboard.writeText(table.innerText).then(() => {
alert('সব রেকর্ড কপি করা হয়েছে!');
});
}
function downloadExcel() {
if (typeof XLSX === 'undefined') {
alert('Excel লাইব্রেরি লোড হয়নি!');
return;
}
const table = document.getElementById('recordsTable');
const wb = XLSX.utils.table_to_book(table, { sheet: "Scanner Records" });
XLSX.writeFile(wb, Intertek_Carton_Records_${new Date().toISOString().slice(0,10)}.xlsx);
}
// ==========================================
// 4. ADMIN ONLY: CREATE & UPDATE EMPLOYEE
// ==========================================
function createEmployee() {
if (currentRole !== 'admin') return;
const newID = document.getElementById('newID').value.trim();
const newPassword = document.getElementById('newPassword').value.trim();
const newRole = document.getElementById('newRole').value;
if (!newID || !newPassword) {
alert('Staff ID এবং Password দিন!');
return;
}
document.getElementById('action').value = 'createEmployee';
document.getElementById('formID').value = currentUser;
document.getElementById('token').value = currentToken;
document.getElementById('formNewID').value = newID;
document.getElementById('formNewPassword').value = newPassword;
document.getElementById('formNewRole').value = newRole;
document.getElementById('apiForm').submit();
document.getElementById('createStatus').innerText = Account request sent for ${newID}!;
document.getElementById('newID').value = '';
document.getElementById('newPassword').value = '';
}
function updateEmployee() {
if (currentRole !== 'admin') return;
const targetID = document.getElementById('targetID').value.trim();
const active = document.getElementById('updateActive').value;
const newPass = document.getElementById('updatePassword').value.trim();
if (!targetID) {
alert('Staff ID দিন!');
return;
}
document.getElementById('action').value = 'updateEmployee';
document.getElementById('formID').value = currentUser;
document.getElementById('token').value = currentToken;
document.getElementById('formTargetID').value = targetID;
document.getElementById('formActive').value = active;
document.getElementById('formNewPassword').value = newPass;
document.getElementById('apiForm').submit();
document.getElementById('updateStatus').innerText = Update request sent for ${targetID}!;
document.getElementById('targetID').value = '';
document.getElementById('updatePassword').value = '';
}

