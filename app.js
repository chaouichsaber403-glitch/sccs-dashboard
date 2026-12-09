/* =====================  PARAMÈTRES  ===================== */
const BROKER = "wss://broker.hivemq.com:8884/mqtt";
const TOPIC  = "sccs/saber2026/data";   // doit être IDENTIQUE à celui de l'ESP32
const SEUIL  = 8;                        // seuil critique (°C), identique au code ESP32
const MAX_POINTS = 60;                   // nombre de points gardés sur la courbe
const TIMEOUT_MS = 10000;                // sans message pendant 10 s => "plus de données"

/* =====================  RACCOURCIS DOM  ===================== */
const $ = (id) => document.getElementById(id);

/* =====================  COURBE  ===================== */
const chart = new Chart($("chart"), {
  type: "line",
  data: {
    labels: [],
    datasets: [
      {
        label: "Température stockage (°C)",
        data: [],
        borderColor: "#2980b9",
        backgroundColor: "rgba(41, 128, 185, .15)",
        fill: true,
        tension: 0.3
      },
      {
        label: "Seuil critique (" + SEUIL + " °C)",
        data: [],
        borderColor: "#e74c3c",
        borderDash: [6, 6],
        pointRadius: 0,
        fill: false
      }
    ]
  },
  options: {
    animation: false,
    responsive: true,
    scales: { y: { title: { display: true, text: "°C" } } }
  }
});

function addPoint(temp) {
  chart.data.labels.push(new Date().toLocaleTimeString());
  chart.data.datasets[0].data.push(temp);
  chart.data.datasets[1].data.push(SEUIL);

  if (chart.data.labels.length > MAX_POINTS) {
    chart.data.labels.shift();
    chart.data.datasets.forEach((ds) => ds.data.shift());
  }
  chart.update();
}

/* =====================  SONNERIE D'ALARME  ===================== */
// Le navigateur interdit de jouer un son avant un clic de l'utilisateur :
// il faut donc appuyer une fois sur le bouton "Activer le son".
let audioCtx = null;
let soundOn = false;
let alarmTimer = null;
let currentState = "";

function beep(freq, duration) {
  const osc = audioCtx.createOscillator();
  const gain = audioCtx.createGain();
  osc.type = "square";
  osc.frequency.value = freq;
  gain.gain.value = 0.15;                    // volume (0 à 1)
  osc.connect(gain);
  gain.connect(audioCtx.destination);
  osc.start();
  osc.stop(audioCtx.currentTime + duration);
}

function alarmPattern() {                    // deux bips : aigu puis grave
  beep(880, 0.25);
  setTimeout(() => beep(660, 0.25), 300);
}

/* ---- Voix : le navigateur lit un texte à voix haute ---- */
let voiceTimer = null;
let currentCause = "";

function speak(text) {
  if (!soundOn || !("speechSynthesis" in window)) return;
  speechSynthesis.cancel();                       // évite d'empiler les phrases
  const u = new SpeechSynthesisUtterance(text);
  u.lang = "fr-FR";                               // voix française
  u.rate = 0.95;                                  // vitesse (1 = normale)
  u.volume = 1;                                   // volume (0 à 1)
  speechSynthesis.speak(u);
}

function alarmSentence() {
  return "Alarme activée";
}

function startAlarmSound() {
  if (!soundOn || alarmTimer) return;
  alarmPattern();
  alarmTimer = setInterval(alarmPattern, 1000);   // bips répétés chaque seconde
  speak(alarmSentence());                         // annonce immédiate
  voiceTimer = setInterval(() => speak(alarmSentence()), 10000);  // puis toutes les 10 s
}

function stopAlarmSound() {
  const wasRinging = alarmTimer !== null;
  clearInterval(alarmTimer);
  clearInterval(voiceTimer);
  alarmTimer = null;
  voiceTimer = null;
  if ("speechSynthesis" in window) speechSynthesis.cancel();
  if (wasRinging) speak("Alarme terminée.");      // annonce de fin
}

$("soundBtn").addEventListener("click", () => {
  if (!audioCtx) audioCtx = new (window.AudioContext || window.webkitAudioContext)();
  if (audioCtx.state === "suspended") audioCtx.resume();

  soundOn = !soundOn;
  $("soundBtn").textContent = soundOn ? "🔊 Son activé" : "🔇 Activer le son";
  $("soundBtn").classList.toggle("on", soundOn);

  if (soundOn) {
    beep(660, 0.15);                         // petit bip de test
    speak("Son activé");                     // test de la voix
    if (currentState === "ALARM") startAlarmSound();
  } else {
    stopAlarmSound();
  }
});

/* =====================  HISTORIQUE DES ALERTES  ===================== */
let lastState = "";

function addAlert(d) {
  const empty = $("noAlert");
  if (empty) empty.remove();

  const row = document.createElement("tr");
  row.innerHTML =
    "<td>" + new Date().toLocaleTimeString() + "</td>" +
    "<td>" + d.state + "</td>" +
    "<td>" + Number(d.temp).toFixed(1) + " °C</td>" +
    "<td>" + (d.cause || "-") + "</td>";
  $("alerts").prepend(row);
}

/* =====================  MISE À JOUR DE L'INTERFACE  ===================== */
function updateUI(d) {
  const temp = Number(d.temp);

  $("temp").textContent = temp.toFixed(1) + " °C";
  $("temp").classList.toggle("alert-text", temp > SEUIL);

  $("amb").textContent = Number(d.tempAmb).toFixed(1) + " °C";
  $("hum").textContent = "Humidité : " + d.hum + " %";

  $("door").textContent = d.door ? "OUVERTE" : "Fermée";
  $("door").classList.toggle("alert-text", !!d.door);

  $("cooling").textContent = d.cooling ? "ON" : "OFF";

  $("state").textContent = d.state;
  $("cause").textContent = d.cause || "\u00A0";
  $("stateCard").className = "card " + d.state;

  $("lastUpdate").textContent = "Dernière mesure : " + new Date().toLocaleTimeString();

  addPoint(temp);

  // Ligne dans l'historique à chaque passage vers un état d'alerte
  if (d.state !== lastState && (d.state === "ALARM" || d.state === "DOOR_OPEN")) {
    addAlert(d);
  }
  lastState = d.state;

  // Sonnerie : active tant que l'état est ALARM, arrêtée dès le retour à la normale
  currentState = d.state;
  currentCause = d.cause || "";
  if (d.state === "ALARM") startAlarmSound();
  else stopAlarmSound();
}

/* =====================  CONNEXION MQTT  ===================== */
const client = mqtt.connect(BROKER, { reconnectPeriod: 3000 });
let watchdog;

client.on("connect", () => {
  $("conn").textContent = "Connecté";
  $("conn").className = "ok";
  client.subscribe(TOPIC);
});

client.on("reconnect", () => {
  $("conn").textContent = "Reconnexion…";
  $("conn").className = "";
});

client.on("close", () => {
  $("conn").textContent = "Déconnecté";
  $("conn").className = "err";
});

client.on("error", (err) => console.error("Erreur MQTT :", err));

client.on("message", (topic, payload) => {
  let d;
  try {
    d = JSON.parse(payload.toString());
  } catch (e) {
    console.warn("Message non JSON ignoré :", payload.toString());
    return;
  }

  console.log("Reçu :", d);          // utile pour déboguer (F12)
  updateUI(d);

  // Surveillance : si plus aucun message n'arrive, on le signale
  clearTimeout(watchdog);
  watchdog = setTimeout(() => {
    $("lastUpdate").textContent = "⚠ Plus de données reçues de l'ESP32";
  }, TIMEOUT_MS);
});