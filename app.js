let html5QrCode = null;
let isScanning = false;

const startScanBtn = document.getElementById('startScanBtn');
const pendingTableBody = document.getElementById('pendingTableBody');
const pendingCountBadge = document.getElementById('pendingCount');
const clearPendingBtn = document.getElementById('clearPendingBtn');
const submitCartonsBtn = document.getElementById('submitCartonsBtn');
const recordsTableBody = document.getElementById('recordsTableBody');
const savedCountBadge = document.getElementById('savedCountBadge');

function updatePendingCount() {
  const rowCount = pendingTableBody.querySelectorAll('tr').length;
  pendingCountBadge.textContent = `Pending: ${rowCount} / 200`;
}

clearPendingBtn.addEventListener('click', function () {
  if (confirm('সব Pending কার্টন মুছে ফেলতে চান?')) {
    pendingTableBody.innerHTML = '';
    updatePendingCount();
  }
});

function onScanSuccess(decodedText) {
  const lines = decodedText.split(/\r?\n|\|/);
  let cartonNo = decodedText.trim();
  let dept = 'GP-Textile';
  let entryDate = new Date().toLocaleDateString('en-GB').replace(/\//g, '-');
  let disposalDate = '22-06-2027';
  let desc = 'Document';

  if (decodedText.includes(':')) {
    lines.forEach(line => {
      if (line.toLowerCase().includes('carton')) cartonNo = line.split(':')[1]?.trim() || cartonNo;
      if (line.toLowerCase().includes('department')) dept = line.split(':')[1]?.trim() || dept;
      if (line.toLowerCase().includes('entry')) entryDate = line.split(':')[1]?.trim() || entryDate;
      if (line.toLowerCase().includes('disposal')) disposalDate = line.split(':')[1]?.trim() || disposalDate;
      if (line.toLowerCase().includes('description')) desc = line.split(':')[1]?.trim() || desc;
    });
  }

  const existingRows = Array.from(pendingTableBody.querySelectorAll('tr td:first-child'));
  if (existingRows.some(td => td.textContent === cartonNo)) {
    alert(`Carton No: ${cartonNo} আগেই লিস্টে যুক্ত আছে!`);
    return;
  }

  const tr = document.createElement('tr');
  tr.innerHTML = `
    <td>${cartonNo}</td>
    <td>${dept}</td>
    <td>${entryDate}</td>
    <td>${disposalDate}</td>
    <td>${desc}</td>
    <td><button class="btn-remove" onclick="this.closest('tr').remove(); updatePendingCount();">Remove</button></td>
  `;
  pendingTableBody.prepend(tr);
  updatePendingCount();
  if (navigator.vibrate) navigator.vibrate(150);
}

startScanBtn.addEventListener('click', async function () {
  if (!isScanning) {
    html5QrCode = new Html5Qrcode("reader");
    try {
      await html5QrCode.start(
        { facingMode: "environment" },
        { fps: 10, qrbox: { width: 200, height: 200 } },
        onScanSuccess
      );
      isScanning = true;
      startScanBtn.textContent = "Stop QR Scan";
      startScanBtn.style.background = "#ef4444";
      startScanBtn.style.color = "#fff";
    } catch (err) {
      alert("ক্যামেরা চালু করা যাচ্ছে না। ব্রাউজারে ক্যামেরা পারমিশন দিন এবং HTTPS লিংক ব্যবহার করুন।");
    }
  } else {
    await html5QrCode.stop();
    isScanning = false;
    startScanBtn.textContent = "Start QR Scan";
    startScanBtn.style.background = "#ffc700";
    startScanBtn.style.color = "#111";
  }
});

submitCartonsBtn.addEventListener('click', function () {
  const rows = pendingTableBody.querySelectorAll('tr');
  if (rows.length === 0) {
    alert('সাবমিট করার মতো কোনো Pending কার্টন নেই!');
    return;
  }

  const rack = document.getElementById('rackInput').value.trim() || '-';
  const row = document.getElementById('rowInput').value.trim() || '-';
  const store = document.getElementById('storeInput').value.trim() || '-';
  const floor = document.getElementById('floorInput').value.trim() || '-';
  const timestamp = new Date().toLocaleString();

  rows.forEach(tr => {
    const cells = tr.querySelectorAll('td');
    const newRow = document.createElement('tr');
    newRow.innerHTML = `
      <td>${cells[0].textContent}</td>
      <td>${cells[1].textContent}</td>
      <td>${cells[2].textContent}</td>
      <td>${cells[3].textContent}</td>
      <td>${rack}</td>
      <td>${row}</td>
      <td>${store}</td>
      <td>${floor}</td>
      <td>Admin</td>
      <td>${timestamp}</td>
    `;
    recordsTableBody.prepend(newRow);
  });

  pendingTableBody.innerHTML = '';
  updatePendingCount();
  savedCountBadge.textContent = `Successfully Saved Cartons: ${recordsTableBody.querySelectorAll('tr').length}`;
  alert('সব কার্টন সফলভাবে সেভ হয়েছে!');
});

document.getElementById('downloadExcelBtn').addEventListener('click', function () {
  let csv = [];
  const rows = document.querySelectorAll('#recordsTable tr');
  rows.forEach(row => {
    const cols = row.querySelectorAll('td, th');
    const rowData = Array.from(cols).map(col => `"${col.innerText}"`);
    csv.push(rowData.join(','));
  });
  const blob = new Blob([csv.join('\n')], { type: 'text/csv' });
  const link = document.createElement('a');
  link.href = URL.createObjectURL(blob);
  link.download = 'Intertek_Carton_Records.csv';
  link.click();
});

document.getElementById('copyDataBtn').addEventListener('click', function () {
  const text = document.getElementById('recordsTable').innerText;
  navigator.clipboard.writeText(text).then(() => alert('সব রেকর্ড কপি হয়েছে!'));
});

updatePendingCount();
