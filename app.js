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