const API_URL = "https://google.com";

// সেশন চেক (অটো-লগআউট বন্ধ করতে সঠিক কী চেক করা হচ্ছে)
const currentUser = localStorage.getItem('intertek_user_id');
const currentRole = (localStorage.getItem('intertek_role') || 'employee').toLowerCase();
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

  if (currentRole === 'admin') {
    document.querySelectorAll('.admin-only').forEach(el => {
      el.style.display = 'block';
    });
  }

  loadScans();
});

function logoutUser() {
  localStorage.removeItem('intertek_user_id');
  localStorage.removeItem('intertek_role');
  localStorage.removeItem('intertek_token');
  window.location.href = 'index.html';
}

// ==========================================
// 1. LIVE CAMERA QR SCANNER (jsQR)
// ==========================================
let videoStream = null;
let scanning = false;
let pendingCartons = [];
let totalSavedCount = 0;

async function startCamera() {
  const video = document.getElementById('video');
  const status = document.getElementById('scannerStatus');
  const btn = document.getElementById('startScanBtn');

  if (scanning) {
    stopCamera();
    return;
  }

  try {
    videoStream = await navigator.mediaDevices.getUserMedia({ video: { facingMode: "environment" } });
    video.srcObject = videoStream;
    video.style.display = 'block';
    scanning = true;
    btn.innerText = 'Stop QR Scan';
    status.innerText = 'Scanning...';
    requestAnimationFrame(scanTick);
  } catch (err) {
    status.innerText = 'Camera Error';
    alert('ক্যামেরা চালু করা যায়নি! অনুগ্রহ করে ব্রাউজারে Camera Permission দিন।');
  }
}

function stopCamera() {
  scanning = false;
  if (videoStream) {
    videoStream.getTracks().forEach(track => track.stop());
    videoStream = null;
  }
  const video = document.getElementById('video');
  if (video) video.style.display = 'none';
  document.getElementById('startScanBtn').innerText = 'Start QR Scan';
  document.getElementById('scannerStatus').innerText = 'Stopped';
}

let lastScannedCode = "";
let lastScanTime = 0;

function scanTick() {
  if (!scanning) return;
  const video = document.getElementById('video');
  const canvas = document.getElementById('canvas');

  if (video.readyState === video.HAVE_ENOUGH_DATA) {
    canvas.height = video.videoHeight;
    canvas.width = video.videoWidth;
    const ctx = canvas.getContext('2d');
    ctx.drawImage(video, 0, 0, canvas.width, canvas.height);
    const imageData = ctx.getImageData(0, 0, canvas.width, canvas.height);

    if (typeof jsQR !== 'undefined') {
      const code = jsQR(imageData.data, imageData.width, imageData.height, { inversionAttempts: "dontInvert" });
      if (code && code.data) {
        const now = Date.now();
        if (code.data !== lastScannedCode || now - lastScanTime > 2500) {
          lastScannedCode = code.data;
          lastScanTime = now;
          handleScannedData(code.data);
        }
      }
    }
  }
  requestAnimationFrame(scanTick);
}

function handleScannedData(rawText) {
  if (pendingCartons.length >= 200) {
    alert('সর্বোচ্চ ২০০টি কার্টন একসাথে জমা করা যাবে!');
    return;
  }

  let cartonObj = { cartonId: rawText.trim(), department: '-', entryDate: '-', disposalDate: '-', description: '-' };

  // যদি QR কোডে JSON বা কমা/লাইন আকারে তথ্য থাকে তবে পার্স করা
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
    const lines = rawText.split(/\r?\n|\|/);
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
    tbody.innerHTML = '<tr><td colspan="6" style="text-align:center;">No pending cartons</td></tr>';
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
    const res = await fetch(`${API_URL}?action=getScans&employeeId=${encodeURIComponent(currentUser)}&token=${encodeURIComponent(currentToken)}`);
    const data = await res.json();
    allRecords = Array.isArray(data) ? data : (data.records || data.data || []);

    if (allRecords.length === 0) {
      tbody.innerHTML = '<tr><td colspan="11" style="text-align:center;">No records found</td></tr>';
      statusEl.innerText = '0 records';
      return;
    }

    tbody.innerHTML = allRecords.map(r => `
      <tr>
        <td>${r.cartonId || r['Carton ID'] || ''}</td>
        <td>${r.department || r['Department'] || ''}</td>
        <td>${r.entryDate || r['Entry Date'] || ''}</td>
        <td>${r.disposalDate || r['Disposal Date'] || ''}</td>
        <td>${r.description || r['Description'] || ''}</td>
        <td>${r.rack || r['Rack'] || ''}</td>
        <td>${r.row || r['Row'] || ''}</td>
        <td>${r.store || r['Store'] || ''}</td>
        <td>${r.floor || r['Floor'] || ''}</td>
        <td>${r.scannedBy || r['Scanned By'] || ''}</td>
        <td>${r.timestamp || r['Timestamp'] || ''}</td>
      </tr>
    `).join('');
    statusEl.innerText = `Total: ${allRecords.length} records`;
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
  XLSX.writeFile(wb, `Intertek_Carton_Records_${new Date().toISOString().slice(0,10)}.xlsx`);
}

// ==========================================
// 4. ADMIN FUNCTIONS (CREATE / UPDATE EMPLOYEE)
// ==========================================
function createEmployee() {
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

  document.getElementById('createStatus').innerText = `Account request sent for ${newID}!`;
  document.getElementById('newID').value = '';
  document.getElementById('newPassword').value = '';
}

function updateEmployee() {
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

  document.getElementById('updateStatus').innerText = `Update request sent for ${targetID}!`;
  document.getElementById('targetID').value = '';
  document.getElementById('updatePassword').value = '';
}

