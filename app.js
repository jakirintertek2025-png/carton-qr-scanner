const video = document.getElementById("video");
const canvas = document.getElementById("canvas");
const ctx = canvas ? canvas.getContext("2d") : null;

let authToken = "";
let employeeName = "";
let userRole = "";

let stream = null;
let lastCode = "";
let saved = 0;

let cameraRunning = false;
let requestType = "";
let requestTimer = null;

let allScanRecords = [];
let pendingCartons = [];
let batchSubmitting = false;

// =====================================
// CHECK LOGIN SESSION ON PAGE LOAD
// =====================================
window.addEventListener("DOMContentLoaded", () => {
  const savedUserStr = localStorage.getItem("loggedUser");
  if (!savedUserStr) {
    window.location.href = "index.html";
    return;
  }

  try {
    const userData = JSON.parse(savedUserStr);
    authToken = userData.token || "";
    employeeName = userData.name || "Staff";
    userRole = (userData.role || "staff").toLowerCase();

    if (!authToken) {
      window.location.href = "index.html";
      return;
    }

    const userBadge = document.getElementById("userBadge");
    if (userBadge) {
      const roleLabel = userRole === "admin" ? "Admin" : "Staff";
      userBadge.innerHTML = `<span class="dot-yellow"></span> ${employeeName} (${roleLabel})`;
    }

    if (userRole === "admin") {
      document.querySelectorAll(".admin-only").forEach(el => {
        el.style.display = "block";
      });
    }

    loadScans();
  } catch (e) {
    localStorage.removeItem("loggedUser");
    window.location.href = "index.html";
  }
});

function logoutUser() {
  localStorage.removeItem("loggedUser");
  window.location.href = "index.html";
}

// =====================================
// SCAN SOUND SYSTEM
// =====================================
let audioContext = null;

async function unlockAudio() {
  try {
    const AudioCtx = window.AudioContext || window.webkitAudioContext;
    if (!AudioCtx) return;
    if (!audioContext) audioContext = new AudioCtx();
    if (audioContext.state === "suspended") await audioContext.resume();
  } catch (error) {
    console.log("Audio initialization failed:", error);
  }
}

function playScanSound(type = "success") {
  try {
    if (!audioContext) return;
    if (audioContext.state !== "running") audioContext.resume();

    const now = audioContext.currentTime;
    const oscillator = audioContext.createOscillator();
    const gain = audioContext.createGain();

    oscillator.connect(gain);
    gain.connect(audioContext.destination);

    if (type === "duplicate") {
      oscillator.type = "sawtooth";
      oscillator.frequency.setValueAtTime(300, now);
      oscillator.frequency.exponentialRampToValueAtTime(150, now + 0.30);

      gain.gain.setValueAtTime(0.0001, now);
      gain.gain.exponentialRampToValueAtTime(0.30, now + 0.025);
      gain.gain.setValueAtTime(0.30, now + 0.12);
      gain.gain.exponentialRampToValueAtTime(0.0001, now + 0.35);

      oscillator.start(now);
      oscillator.stop(now + 0.36);
    } else {
      oscillator.type = "sine";
      oscillator.frequency.setValueAtTime(1100, now);

      gain.gain.setValueAtTime(0.0001, now);
      gain.gain.exponentialRampToValueAtTime(0.22, now + 0.02);
      gain.gain.exponentialRampToValueAtTime(0.0001, now + 0.18);

      oscillator.start(now);
      oscillator.stop(now + 0.19);
    }
  } catch (error) {
    console.log("Scan sound error:", error);
  }
}

// =====================================
// API REQUEST & RESPONSE HANDLER
// =====================================
function sendRequest(action, fields = {}) {
  if (requestType) {
    alert("Please wait. Another request is processing.");
    return false;
  }

  if (requestTimer) clearTimeout(requestTimer);
  requestType = action;

  document.getElementById("action").value = action;
  document.getElementById("token").value = authToken;
  document.getElementById("payload").value = fields.payload || "";

  const mapping = {
    employeeId: "formID",
    password: "formPassword",
    newID: "formNewID",
    newPassword: "formNewPassword",
    newRole: "formNewRole",
    targetID: "formTargetID",
    active: "formActive"
  };

  Object.keys(mapping).forEach(key => {
    document.getElementById(mapping[key]).value = fields[key] || "";
  });

  document.getElementById("apiForm").submit();

  requestTimer = setTimeout(() => {
    if (requestType === action) {
      requestType = "";
      requestTimer = null;
      showActionError(action, "No response from server. Please try again.");
    }
  }, 30000);

  return true;
}

function showActionError(action, message) {
  if (action === "saveBatch") {
    batchSubmitting = false;
    document.getElementById("submitCartonsBtn").disabled = false;
    document.getElementById("batchStatus").innerText = message;
  } else if (action === "createUser") {
    document.getElementById("createStatus").innerText = message;
  } else if (action === "updateUser") {
    document.getElementById("updateStatus").innerText = message;
  } else if (action === "getScans") {
    document.getElementById("scanStatus").innerText = message;
  } else {
    document.getElementById("scannerStatus").innerText = message;
  }
}

window.addEventListener("message", function (event) {
  const msg = event.data;
  if (!msg || msg.type !== "CARTON_API") return;

  const data = msg.data || {};
  const action = requestType;
  if (!action) return;

  if (requestTimer) clearTimeout(requestTimer);
  requestTimer = null;
  requestType = "";

  if (action === "saveBatch") {
    batchSubmitting = false;
    document.getElementById("submitCartonsBtn").disabled = false;

    if (data.ok) {
      const savedCount = Number(data.savedCount || 0);
      saved += savedCount;

      document.getElementById("savedCountBadge").innerText = "Successfully Saved Cartons: " + saved;
      document.getElementById("batchStatus").innerText = "Successfully saved " + savedCount + " Cartons!";
      document.getElementById("scannerStatus").innerText = "Batch saved successfully.";

      pendingCartons = [];
      displayPending();

      document.getElementById("rackInput").value = "";
      document.getElementById("rowInput").value = "";
      document.getElementById("storeInput").value = "";
      document.getElementById("floorInput").value = "";

      loadScans();
    } else {
      document.getElementById("batchStatus").innerText = "Save failed: " + (data.error || "Unknown error");
    }
  } else if (action === "createUser") {
    document.getElementById("createStatus").innerText = data.message || data.error || "Done";
    if (data.ok) {
      document.getElementById("newID").value = "";
      document.getElementById("newPassword").value = "";
    }
  } else if (action === "updateUser") {
    document.getElementById("updateStatus").innerText = data.message || data.error || "Done";
    if (data.ok) {
      document.getElementById("updatePassword").value = "";
      document.getElementById("updateActive").value = "";
    }
  } else if (action === "getScans") {
    if (data.ok) {
      displayScans(data.records || []);
    } else {
      document.getElementById("scanStatus").innerText = data.error || "Error loading records";
    }
  }
});

// =====================================
// ADMIN ACTIONS
// =====================================
function createEmployee() {
  if (userRole !== "admin") return;

  const id = document.getElementById("newID").value.trim();
  const pass = document.getElementById("newPassword").value;
  const role = document.getElementById("newRole").value;

  if (!id || !pass) {
    document.getElementById("createStatus").innerText = "Enter Staff ID and Password.";
    return;
  }

  document.getElementById("createStatus").innerText = "Creating account...";
  sendRequest("createUser", { newID: id, newPassword: pass, newRole: role });
}

function updateEmployee() {
  if (userRole !== "admin") return;

  const id = document.getElementById("targetID").value.trim();
  const pass = document.getElementById("updatePassword").value;
  const active = document.getElementById("updateActive").value;

  if (!id) {
    document.getElementById("updateStatus").innerText = "Enter a Staff ID.";
    return;
  }
  if (!pass && !active) {
    document.getElementById("updateStatus").innerText = "Choose a status or enter a new password.";
    return;
  }

  document.getElementById("updateStatus").innerText = "Updating...";
  sendRequest("updateUser", { targetID: id, newPassword: pass, active: active });
}
// =====================================
// RECORDS DISPLAY, COPY & EXCEL
// =====================================
function loadScans() {
  if (!authToken) return;
  document.getElementById("scanStatus").innerText = "Loading records...";
  sendRequest("getScans");
}

function displayScans(records) {
  const tbody = document.getElementById("recordsTableBody");
  tbody.innerHTML = "";

  allScanRecords = records || [];
  document.getElementById("scanStatus").innerText = "Total records: " + allScanRecords.length;

  if (!allScanRecords.length) {
    tbody.innerHTML = "<tr><td colspan='11' style='text-align:center;'>No scan records found</td></tr>";
    return;
  }

  allScanRecords.forEach(record => {
    const tr = document.createElement("tr");
    for (let i = 0; i < 11; i++) {
      const td = document.createElement("td");
      td.textContent = record[i] || "";
      tr.appendChild(td);
    }
    tbody.appendChild(tr);
  });
}

async function copyAllScans() {
  if (!allScanRecords.length) {
    alert("No scan records available!");
    return;
  }

  const headers = [
    "Carton ID", "Department", "Entry Date", "Disposal Date",
    "Description", "Rack", "Row", "Store", "Floor", "Scanned By", "Timestamp"
  ];

  const rows = [headers, ...allScanRecords];
  const text = rows.map(row =>
    row.map(val => String(val ?? "").replace(/\t/g, " ").replace(/\r?\n/g, " ")).join("\t")
  ).join("\n");

  try {
    await navigator.clipboard.writeText(text);
    alert("All records copied! Paste in Google Sheets or Excel.");
  } catch (error) {
    alert("Copy failed. Please use HTTPS in Chrome.");
  }
}

function downloadExcel() {
  if (!allScanRecords.length) {
    alert("No scan records available!");
    return;
  }
  if (typeof XLSX === "undefined") {
    alert("Excel library not loaded. Check internet connection.");
    return;
  }

  const headers = [
    "Carton ID", "Department", "Entry Date", "Disposal Date",
    "Description", "Rack", "Row", "Store", "Floor", "Scanned By", "Timestamp"
  ];

  const worksheet = XLSX.utils.aoa_to_sheet([headers, ...allScanRecords]);
  worksheet["!cols"] = [
    { wch: 16 }, { wch: 18 }, { wch: 16 }, { wch: 16 },
    { wch: 28 }, { wch: 14 }, { wch: 14 }, { wch: 18 },
    { wch: 16 }, { wch: 18 }, { wch: 22 }
  ];

  const workbook = XLSX.utils.book_new();
  XLSX.utils.book_append_sheet(workbook, worksheet, "Scanner Records");
  XLSX.writeFile(workbook, "Carton_Scanner_Records.xlsx");
}

// =====================================
// PENDING CARTONS & BATCH SUBMIT
// =====================================
function addToPending(lines) {
  if (pendingCartons.length >= 200) {
    document.getElementById("scannerStatus").innerText = "Max 200 Cartons reached!";
    return;
  }

  const cartonNumber = String(lines[0]).trim();
  const duplicate = pendingCartons.some(item =>
    String(item.carton).trim().toLowerCase() === cartonNumber.toLowerCase()
  );

  if (duplicate) {
    playScanSound("duplicate");
    document.getElementById("scannerStatus").innerText = "DUPLICATE: " + cartonNumber;
    return;
  }

  const carton = {
    carton: lines[0] || "",
    department: lines[1] || "",
    entry: lines[2] || "",
    disposal: lines[3] || "",
    description: lines.slice(4).join(" "),
    scanTime: new Date().toISOString()
  };

  pendingCartons.push(carton);
  playScanSound("success");
  displayPending();

  document.getElementById("scannerStatus").innerText = "Added: " + carton.carton;
  document.getElementById("batchStatus").innerText = "";
}

function displayPending() {
  const tbody = document.getElementById("pendingTableBody");
  tbody.innerHTML = "";

  document.getElementById("pendingCount").innerText = `Pending: ${pendingCartons.length} / 200`;

  if (!pendingCartons.length) {
    tbody.innerHTML = "<tr><td colspan='6' style='text-align:center;'>No pending cartons</td></tr>";
    return;
  }

  pendingCartons.forEach((item, index) => {
    const tr = document.createElement("tr");
    const values = [item.carton, item.department, item.entry, item.disposal, item.description];

    values.forEach(val => {
      const td = document.createElement("td");
      td.textContent = val || "";
      tr.appendChild(td);
    });

    const actionTd = document.createElement("td");
    const removeBtn = document.createElement("button");
    removeBtn.textContent = "Remove";
    removeBtn.className = "btn-remove";
    removeBtn.onclick = () => removePending(index);

    actionTd.appendChild(removeBtn);
    tr.appendChild(actionTd);
    tbody.appendChild(tr);
  });
}

function removePending(index) {
  if (batchSubmitting) return;
  pendingCartons.splice(index, 1);
  displayPending();
}

function clearPending() {
  if (batchSubmitting || !pendingCartons.length) return;
  if (!confirm("Are you sure you want to clear all pending cartons?")) return;

  pendingCartons = [];
  displayPending();
  document.getElementById("batchStatus").innerText = "Pending list cleared.";
  lastCode = "";
}

function submitBatch() {
  if (batchSubmitting) return;
  if (requestType) {
    alert("Please wait for the previous request to finish.");
    return;
  }
  if (pendingCartons.length === 0) {
    document.getElementById("batchStatus").innerText = "Please scan Cartons first.";
    return;
  }

  const rackNumber = document.getElementById("rackInput").value.trim();
  const row = document.getElementById("rowInput").value;
  const storeName = document.getElementById("storeInput").value.trim();
  const floor = document.getElementById("floorInput").value.trim();

  if (!rackNumber || !row || !storeName || !floor) {
    document.getElementById("batchStatus").innerText = "Please fill Rack, Row, Store Name, and Floor.";
    return;
  }

  if (!confirm(`Submit ${pendingCartons.length} Cartons with this Location Information?`)) return;

  const batchData = {
    cartons: pendingCartons,
    location: {
      rackNumber: rackNumber,
      row: row,
      storeName: storeName,
      floor: floor
    }
  };

  batchSubmitting = true;
  document.getElementById("submitCartonsBtn").disabled = true;
  document.getElementById("batchStatus").innerText = `Submitting ${pendingCartons.length} Cartons... Please wait.`;

  sendRequest("saveBatch", { payload: JSON.stringify(batchData) });

  if (!requestType) {
    batchSubmitting = false;
    document.getElementById("submitCartonsBtn").disabled = false;
  }
}

// =====================================
// CAMERA & QR SCANNER (jsQR)
// =====================================
async function startCamera() {
  if (!authToken) return;

  try {
    await unlockAudio();

    if (!navigator.mediaDevices || !navigator.mediaDevices.getUserMedia) {
      throw new Error("Open the HTTPS website in Chrome.");
    }

    stream = await navigator.mediaDevices.getUserMedia({
      video: { facingMode: { ideal: "environment" } },
      audio: false
    });

    video.srcObject = stream;
    video.style.display = "block";
    await video.play();

    cameraRunning = true;
    document.getElementById("startScanBtn").style.display = "none";
    document.getElementById("scannerStatus").innerText = "Scanning...";

    requestAnimationFrame(scanQR);
  } catch (error) {
    document.getElementById("scannerStatus").innerText = "Camera Error: " + error.message;
  }
}

function scanQR() {
  if (!cameraRunning) return;

  if (video.readyState === video.HAVE_ENOUGH_DATA && !batchSubmitting) {
    canvas.width = video.videoWidth;
    canvas.height = video.videoHeight;

    if (canvas.width && canvas.height) {
      ctx.drawImage(video, 0, 0, canvas.width, canvas.height);
      const imageData = ctx.getImageData(0, 0, canvas.width, canvas.height);

      const code = jsQR(imageData.data, imageData.width, imageData.height, {
        inversionAttempts: "attemptBoth"
      });

      if (code && code.data) {
        if (code.data !== lastCode) {
          lastCode = code.data;

          const lines = code.data.split(/\r?\n/).map(s => s.trim()).filter(Boolean);
          if (lines.length > 0) {
            addToPending(lines);
          }

          setTimeout(() => { lastCode = ""; }, 2500);
        }
      }
    }
  }

  requestAnimationFrame(scanQR);
}

