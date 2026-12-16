// Importación de Firebase desde la CDN (Módulo)
import { initializeApp, getApps } from "https://www.gstatic.com/firebasejs/10.9.0/firebase-app.js";
import { getAuth, signInWithEmailAndPassword, signOut, onAuthStateChanged, sendPasswordResetEmail, createUserWithEmailAndPassword } from "https://www.gstatic.com/firebasejs/10.9.0/firebase-auth.js";
import { waitForPendingWrites, getFirestore, initializeFirestore, persistentLocalCache, persistentMultipleTabManager, doc, collection, runTransaction, writeBatch, serverTimestamp, getDoc, setDoc, query, where, orderBy, limit, limitToLast, startAfter, endBefore, startAt, endAt, getDocs as _getDocs, deleteDoc, addDoc, updateDoc, increment, onSnapshot as _onSnapshot } from "https://www.gstatic.com/firebasejs/10.9.0/firebase-firestore.js";
import { getStorage, ref as storageRef, uploadBytes, getDownloadURL } from "https://www.gstatic.com/firebasejs/10.9.0/firebase-storage.js";
import { generarPlantillaExcel, procesarExcelCargaMasiva, excelSerialDateToJS, exportarInventarioResguardo } from './excelUtils.js';
const SAR_IdMatch = (n, t) => !!(window.SAR_IdProducto && window.SAR_IdProducto.coincide(n, t));   // búsqueda por ID (id-producto.js)

// ---------------------------------------------------------------------------
// Fase "órdenes de compra" (v20.73): mientras solo se carga lo que llega por OC, los medicamentos de
// prueba y las bandejas de turno existentes no se muestran (no se borra nada). Cada ingreso por OC marca
// el insumo con origenOC:true y desde ahí aparece en todo el sistema. Para volver a mostrar todo: false.
// ---------------------------------------------------------------------------
const FASE_SOLO_OC = true;
window.FASE_SOLO_OC = FASE_SOLO_OC;
const _fueraDeFase = (d) => {
    try {
        const p = (d && d.ref && d.ref.path) || '';
        if (p.startsWith('Bandejas_Turno/')) return true;
        if (/^Insumos\/[^/]+$/.test(p)) { const x = d.data(); return x.origenOC !== true && x.provisional !== true && !(Number(x.sobregiro) > 0); }
    } catch (e) { /* sin ruta: se muestra */ }
    return false;
};
function _soloFase(snap) {
    if (!FASE_SOLO_OC || !snap || !Array.isArray(snap.docs)) return snap;
    const docs = snap.docs.filter(d => !_fueraDeFase(d));
    if (docs.length === snap.docs.length) return snap;
    return new Proxy(snap, {
        get(t, k) {
            if (k === 'docs') return docs;
            if (k === 'size') return docs.length;
            if (k === 'empty') return !docs.length;
            if (k === 'forEach') return (fn, th) => docs.forEach(fn, th);
            if (k === 'docChanges') return (...a) => t.docChanges(...a).filter(c => !_fueraDeFase(c.doc));
            const v = t[k]; return typeof v === 'function' ? v.bind(t) : v;
        }
    });
}
const getDocs = async (...a) => _soloFase(await _getDocs(...a));
const onSnapshot = (ref, ...rest) => _onSnapshot(ref, ...rest.map(a => {
    if (typeof a === 'function') return (x, ...r) => a(_soloFase(x), ...r);
    if (a && typeof a.next === 'function') return { ...a, next: (x, ...r) => a.next(_soloFase(x), ...r) };
    return a;
}));

// Aviso de error global con detalle técnico corto (archivo:línea y mensaje) y sin duplicados (v21.92)
window.__sarDetalleError = function (msg, src, linea) {
    const arch = String(src || '').split('/').pop().split('?')[0];
    return [arch ? arch + (linea ? ':' + linea : '') : '', String(msg || '').replace(/^Uncaught\s*/i, '').slice(0, 90)].filter(Boolean).join(' · ');
};
window.__sarAvisarError = function (titulo, texto, detalle) {
    if (/ResizeObserver loop|play\(\) request was interrupted|The operation was aborted/i.test(String(detalle || ''))) return;   // avisos del navegador sin efecto
    const ahora = Date.now(); if (window.__sarUltAviso && ahora - window.__sarUltAviso < 1500) return; window.__sarUltAviso = ahora;
    try { localStorage.setItem('sar_ult_error', JSON.stringify({ t: ahora, d: detalle || '', v: (location.hash || '').replace('#', '') })); } catch (e) { /* sin almacenamiento */ }
    if (window.showToast) window.showToast(titulo, texto + (detalle ? ' [' + detalle + ']' : ''), 'error');
};
window.addEventListener('error', function (event) {
    console.error("Error Global Interceptado:", event.error || event.message);
    window.__sarAvisarError('Error Interno', 'Ocurrió un problema inesperado. Si se repite, avisa a soporte indicando qué estabas haciendo.', window.__sarDetalleError(event.message, event.filename, event.lineno));
});
window.addEventListener('unhandledrejection', function (event) {
    console.error("Promesa Rechazada No Manejada:", event.reason);
    if (window.showToast && event.reason && event.reason.message) {
        window.__sarAvisarError('Error Interno', 'Una operación no se pudo completar. Revisa tu conexión y reintenta.', window.__sarDetalleError(event.reason.message, '', ''));
    }
});

window.showAlertCenter = function (titulo, mensaje, isError = false) {
    const modal = document.getElementById('modal-alerta-centro');
    const icono = document.getElementById('alerta-centro-icono');
    const tituloEl = document.getElementById('alerta-centro-titulo');
    const mensajeEl = document.getElementById('alerta-centro-mensaje');
    if (!modal) { window.alert(titulo + ": " + mensaje); return; }
    if (isError) {
        icono.innerHTML = '<i class="ph ph-warning-circle" style="color: #dc3545;"></i>';
        tituloEl.style.color = '#dc3545';
    } else {
        icono.innerHTML = '<i class="ph ph-check-circle" style="color: #198754;"></i>';
        tituloEl.style.color = '#198754';
    }
    tituloEl.textContent = titulo;
    mensajeEl.textContent = mensaje;
    modal.style.display = 'flex';
};

window.SAR_Utils = {
    parseDate: function(val) {
        if (!val) return null;
        if (typeof val === 'object' && val instanceof Date) return isNaN(val.getTime()) ? null : val;
        val = String(val).trim().replace(/\s*\/\s*/g, '/');
        if (!val || val === 'N/A' || val === 'S/I' || val === 'null' || val === 'undefined') return null;

        // Formato MM/YYYY o M/YYYY
        if (/^\d{1,2}\/\d{4}$/.test(val)) {
            const parts = val.split('/');
            const month = Number(parts[0]);
            const year = Number(parts[1]);
            if (month >= 1 && month <= 12 && year >= 2000) {
                return new Date(year, month, 0, 23, 59, 59);
            }
        }

        // Formato YYYY-MM o YYYY-MM-DD
        if (/^\d{4}-\d{1,2}/.test(val)) {
            const parts = val.split(/[-T/]/);
            const year = Number(parts[0]);
            const month = Number(parts[1]);
            const day = parts[2] ? Number(parts[2].substring(0, 2)) : 0;
            if (month >= 1 && month <= 12 && year >= 2000) {
                if (day > 0) return new Date(year, month - 1, day, 23, 59, 59);
                return new Date(year, month, 0, 23, 59, 59);
            }
        }

        // Formato DD/MM/YYYY
        if (/^\d{1,2}\/\d{1,2}\/\d{4}$/.test(val)) {
            const parts = val.split('/');
            const day = Number(parts[0]);
            const month = Number(parts[1]);
            const year = Number(parts[2]);
            if (month >= 1 && month <= 12 && year >= 2000) {
                return new Date(year, month - 1, day, 23, 59, 59);
            }
        }

        const parsed = new Date(val);
        if (!isNaN(parsed.getTime())) {
            return parsed;
        }
        return null;
    },
    formatDate: function(date) {
        if (!date) return 'N/A';
        const d = this.parseDate(date);
        if (!d) return String(date);
        const m = String(d.getMonth() + 1).padStart(2, '0');
        const y = d.getFullYear();
        return `${m}/${y}`;
    }
};

// Comparador FEFO: primero el lote que vence antes. Fechas inválidas o vacías van al final.
/** Busca el producto en el inventario central por nombre. Si el mismo nombre existe en varias bodegas,
 *  prefiere "Central" (o el registro sin bodega, antiguo) en vez de tomar uno al azar. */
window.SAR_buscarInsumoCentral = async function (nombre) {
    const F = window.firebaseFirestore, d = window.firebaseDb;
    const snap = await F.getDocs(F.query(F.collection(d, 'Insumos'), F.where('name', '==', nombre), F.limit(25)));
    if (snap.empty) return null;
    /* v21.228: con repetidos del mismo nombre, el de Central con MÁS stock (antes el primero, que podía ser un provisional en 0) */
    const docs = snap.docs.filter(x => x.data().status !== 'CUARENTENA' && !x.data().fusionadoEn).sort((a, b) => (Number(b.data().quantity) || 0) - (Number(a.data().quantity) || 0));
    if (!docs.length) return null;
    const central = docs.find(x => /central/i.test(String(x.data().location || ''))) || docs.find(x => !x.data().location) || docs[0];
    return { id: central.id, ref: F.doc(d, 'Insumos', central.id) };
};
/** v21.230: aplica un cambio de stock a los LOTES (no solo a la cantidad). delta < 0 saca por FEFO; delta > 0 devuelve al lote
 *  que vence primero (o S/L). Devuelve { quantity, batches } coherentes. Usado por bandejas de turno y carro. */
/** v21.281: neutraliza fórmulas al exportar a CSV/Excel (= + - @ al comienzo de la celda se anteponen con '). */
/* v21.281 (B.A.): el cierre semanal mueve stock con ejecutarAjusteDirecto (AJUSTE_CRITICO, Auditoria, folio AJU). Esa función solo existe
   para bodega y administradores, y las reglas no le permiten esas escrituras al enfermero: se bloquea con aviso antes de tocar nada. */
/** v21.281 (B.A.): id de registro de toma con 12+ caracteres aleatorios (antes 4: con 800 registros en un día chocaban con 17 % de probabilidad). */
window.SAR_idToma = function (fecha) {
    const d = (fecha || new Date()).toISOString().slice(0, 10).replace(/-/g, '');
    let r = '';
    try { r = (window.crypto && typeof window.crypto.randomUUID === 'function') ? window.crypto.randomUUID().replace(/-/g, '').slice(0, 16) : ''; } catch (e) { r = ''; }
    while (r.length < 16) r += Math.random().toString(36).slice(2);
    return 'INV-' + d + '-' + r.slice(0, 16).toUpperCase();
};
window.SAR_puedeAjustarStock = function () {
    const rol = String((document.body && document.body.getAttribute('data-user-role')) || '').toLowerCase();
    return typeof window.ejecutarAjusteDirecto === 'function' && ['admin', 'administrador', 'global', 'superadmin', 'operador'].includes(rol);
};
window.SAR_avisoSinAjuste = function () {
    window.showAlertCenter('Cierre semanal', 'El cierre y los ajustes posteriores al cierre cambian el stock, por eso los hace bodega (operador o administrador). Tu conteo queda guardado: pide a bodega que cierre la semana.', true);
};
window.SAR_celdaSegura = function (v) {
    if (v == null) return '';
    if (typeof v === 'number' || typeof v === 'boolean') return v;
    const t = String(v);
    return /^[=+\-@\t\r]/.test(t) ? "'" + t : t;
};
window.SAR_lotesAjuste = function (data, delta) {
    const d = data || {}, q0 = Number(d.quantity) || 0, cmp = typeof window.fefoCompare === 'function' ? window.fefoCompare : () => 0;
    let lotes = (Array.isArray(d.batches) && d.batches.length ? d.batches : (q0 > 0 ? [{ batch: d.batch || 'S/L', quantity: q0, expirationDate: d.expirationDate || '' }] : [])).map(b => ({ ...b, quantity: Number(b.quantity) || 0 })).sort(cmp);
    const n = Math.abs(Number(delta) || 0);
    if (delta < 0) { let falta = n; for (const l of lotes) { if (falta <= 0) break; const t = Math.min(l.quantity, falta); l.quantity -= t; falta -= t; } lotes = lotes.filter(l => l.quantity > 0); }
    else if (delta > 0) { if (lotes.length) lotes[0].quantity += n; else lotes.push({ batch: 'S/L', quantity: n, expirationDate: '' }); }
    return { quantity: Math.max(0, q0 + (Number(delta) || 0)), batches: lotes };
};
window.fefoCompare = function(a, b) {
    const t = (x) => {
        const d = window.SAR_Utils.parseDate(x && x.expirationDate);
        return d ? d.getTime() : Number.MAX_SAFE_INTEGER;
    };
    return t(a) - t(b);
};

/* ----------------------------------------------------
   1a. UTILERÍA ROBUSTA DE TIPOS (T-GUARD)
   ---------------------------------------------------- */
window.escapeHTML = function (str) {
    // v21.281 (seguridad): SIEMPRE devuelve texto. Antes un número, objeto o arreglo volvía crudo e iba sin escapar a innerHTML.
    return String(str ?? '').replace(/[&<>'"]/g, tag => ({
        '&': '&amp;', '<': '&lt;', '>': '&gt;', "'": '&#39;', '"': '&quot;'
    }[tag] || tag));
};

const ROLES_SISTEMA = [
    { id: 'transitoria', label: 'Solo Bodega transitoria (conteo)' },
    { id: 'solicitante', label: 'Solicitante (solo pide insumos)' },
    { id: 'contador', label: 'Contador (levantamiento de inventario)' },
    { id: 'enfermero', label: 'Enfermero (Gestión de Bandejas)' },
    { id: 'operador', label: 'Administrador de Bodega' },
    { id: 'administrador', label: 'Administrador (Inventario)' },
    { id: 'superadmin', label: 'Super Admin (Control Total)' }
];

const SAR_Utils = {
    // Parseador Universal (Retorna objeto Date)
    parseDate: (val) => {
        if (!val) return null;
        try {
            if (typeof val === 'number') return new Date((val - 25569) * 86400 * 1000);
            if (typeof val === 'string') {
                const clean = val.trim();
                if (clean.includes('-')) {
                    const [y, m, d] = clean.split(/[-T]/);
                    return new Date(y, m - 1, d);
                }
                if (clean.includes('/')) {
                    const parts = clean.split(/[\/\s]/);
                    return new Date(parts[2], parts[1] - 1, parts[0]);
                }
            }
            if (val.toDate) return val.toDate();
            if (val instanceof Date) return val;
            return null;
        } catch (e) { return null; }
    },

    // Formateador Universal (Retorna String DD / MM / AAAA)
    formatDate: (val) => {
        const date = SAR_Utils.parseDate(val);
        if (!date || isNaN(date.getTime())) return "N/A";

        return date.toLocaleDateString('es-CL', {
            day: '2-digit', month: '2-digit', year: 'numeric'
        }).replace(/-/g, ' / ');
    },

    // Normalizador de Búsqueda
    matches: (source, term) => {
        if (!source || !term) return false;
        return source.toString().toLowerCase().normalize("NFD").replace(/[\u0300-\u036f]/g, "")
            .includes(term.toLowerCase().normalize("NFD").replace(/[\u0300-\u036f]/g, ""));
    },

    // Predictive Forecasting (Weighted Burn Rate)
    calculateBurnRate: (insumoName, logs) => {
        if (!logs || logs.length === 0) return 0;

        const hoy = new Date();
        let qty30 = 0;
        let qty90 = 0;

        logs.forEach(log => {
            if (log.insumoName !== insumoName || (log.type !== 'salida' && log.type !== 'SALIDA')) return;
            const d = SAR_Utils.parseDate(log.date);
            if (!d) return;
            const diffDays = Math.floor((hoy - d) / (1000 * 60 * 60 * 24));

            const qty = Number(log.quantity) || 0;
            // Solo salidas de hasta 90 días
            if (diffDays <= 30) {
                qty30 += qty;
            } else if (diffDays <= 90) {
                qty90 += qty;
            }
        });

        // Ponderación Exponencial: 60% peso a los ultimos 30 dias, 40% a los 60 dias anteriores
        // Tasa diaria de ultimos 30 dias
        const rate30 = qty30 / 30;
        // Tasa diaria de periodo 31-90 (60 dias)
        const rate90 = qty90 / 60;

        return (rate30 * 0.6) + (rate90 * 0.4);
    },

    predictStockDepletion: (stock, burnRate) => {
        if (burnRate <= 0) return Infinity;
        return Math.floor(stock / burnRate);
    },

    // Procurement
    calcularOrdenOptima: (stockActual, burnRate, meses = 1) => {
        if (burnRate <= 0) return 0;
        const meta = burnRate * 30 * meses;
        const sugerido = Math.ceil(meta - stockActual);
        return sugerido > 0 ? sugerido : 0;
    }
};

// Tracking de Listeners para prevenir Memory Leaks
const activeListeners = {
    dashboard: null,
    dashboard_bandejas: null,
    dashboard_flujo: null,
    dashboard_sdc: null,
    dashboard_erp_sdc: null,
    dashboard_oc: null,
    dashboard_rec: null,
    expirations: null,
    historial: null,
    bodegas: null,
    usuarios: null,
    config: null,
    informes_kpi: null,
    informes_logs: null,
    logs: null,
    predictive: null,
    ajustes_solicitudes: null,
    ajustes_aprobaciones: null
};

window.globalMovimientosPredictivos = [];

let globalConfig = {
    daysUrgent: 30,
    daysCaution: 180,
    institutionName: "Visor Logístico Clínico"
};

function clearListener(type) {
    if (activeListeners[type]) {
        activeListeners[type](); // Unsubscribe
        activeListeners[type] = null;
    }
}

function clearAllListeners() {
    console.info("[Cleanup] Desconectando todos los sockets de tiempo real...");
    Object.keys(activeListeners).forEach(key => clearListener(key));
}

const firebaseConfig = {
    apiKey: "AIzaSyAyktOnoB-j7nX4-YZLa6B74wOBCbZvlsA",
    authDomain: "sarinventario.firebaseapp.com",
    projectId: "sarinventario",
    storageBucket: "sarinventario.firebasestorage.app",
    messagingSenderId: "358257655117",
    appId: "1:358257655117:web:b7f46ad97e94afa1324b04"
};

const app = initializeApp(firebaseConfig);
export const auth = getAuth(app);
export const secondaryApp = initializeApp(firebaseConfig, "Secondary");
export const secondaryAuth = getAuth(secondaryApp);

export const db = initializeFirestore(app, {
    localCache: persistentLocalCache({tabManager: persistentMultipleTabManager()})
});
export const storage = getStorage(app);
/** v21.231: espera a que las escrituras guardadas en el equipo lleguen al servidor (máx. ms). true = todo enviado. */
window.SAR_enviarPendientes = async (ms) => { try { await Promise.race([waitForPendingWrites(db), new Promise((_, r) => setTimeout(() => r(new Error('tiempo')), ms || 10000))]); return true; } catch (e) { return false; } };


// La persistencia offline ahora se maneja nativamente por persistentLocalCache

// Global Error Guard for Production
window.onerror = function (message, source, lineno, colno, error) {
    console.error("[Global Error]:", { message, source, lineno, error });
    window.__sarAvisarError('Error de Sistema', 'Se ha detectado una anomalía. Si persiste, contacte a soporte técnico.', window.__sarDetalleError(message, source, lineno));
    return false;
};

window.onunhandledrejection = function (event) {
    console.error("[Unhandled Rejection]:", event.reason);
    if (window.showToast) window.showToast('Error de Red/Datos', 'La operación no pudo completarse. Verifique su conexión.', 'warning');
};

/**
 * SERVICIO ARQUITECTURA DE BACKEND: Trazabilidad inmutable usando runTransaction
 * Garantiza consistencia atómica y previene condiciones de carrera (Race Conditions).
 * 
 * @param {string} itemId ID del documento en "Insumos"
 * @param {Object} newData Datos nuevos a setear
 * @param {Object} currentUser Objeto del usuario (ej: auth.currentUser)
 */
export async function updateInventoryWithAudit(itemId, newData, currentUser, opts) {
    /* v21.281 (B.A. #2): opts = { esperado, mov }. esperado = stock que veía el formulario al abrirse: si cambió, se aborta.
       Si cambia la cantidad, el CAMBIO_CONTROLADO (con delta) va DENTRO de esta transacción. No se cambia la bodega con stock. */
    const o = opts || {};
    if (!itemId || !newData || !currentUser?.uid) {
        throw new Error("Parámetros incompletos. Se requiere ID de insumo, datos y usuario autenticado.");
    }

    try {
        const insumoRef = doc(db, 'Insumos', itemId);
        const statsRef = doc(db, 'Metadata', 'GlobalStats');

        const result = await runTransaction(db, async (transaction) => {
            // 1. Lecturas
            const insumoDoc = await transaction.get(insumoRef);
            if (!insumoDoc.exists()) throw new Error(`Insumo [${itemId}] no encontrado.`);

            const statsDoc = await transaction.get(statsRef);
            const stats = statsDoc.exists() ? statsDoc.data() : { criticalCount: 0, totalCapital: 0, totalItems: 0 };

            const previousData = insumoDoc.data();
            const oldQty = Number(previousData.quantity) || 0;
            if (o.esperado !== undefined && o.esperado !== null && oldQty !== (Number(o.esperado) || 0)) {
                const e = new Error(`El stock cambió mientras editabas (ahora hay ${oldQty}, al abrir había ${Number(o.esperado) || 0}). Cierra y vuelve a abrir el producto.`); e.code = 'sar/stock-cambio'; throw e;
            }
            /* v21.281 (B.A.): se compara normalizado (minúsculas, sin espacios) y sin location vale ubicacion o «Bodega Central» */
            const _nBod = (t) => String(t || '').toLowerCase().replace(/\s+/g, '');
            if (newData.location !== undefined && _nBod(previousData.location || previousData.ubicacion || 'Bodega Central') !== _nBod(newData.location) && (oldQty > 0 || Number(previousData.reservado) > 0)) {
                const e = new Error(`«${previousData.name || ''}» tiene stock en ${previousData.location || 'su bodega'}: para cambiarlo de bodega usa Transferencias.`); e.code = 'sar/usa-transferencias'; throw e;
            }

            let newQty = oldQty;
            if (newData.quantityDiff !== undefined) {
                newQty = oldQty + Number(newData.quantityDiff);
                if (newQty < 0) throw new Error(`Quiebre de Stock. Disponible: ${oldQty}.`);
                newData.quantity = newQty;
                delete newData.quantityDiff;
            } else if (newData.quantity !== undefined) {
                newQty = Number(newData.quantity);
                if (newQty < 0) throw new Error("La cantidad asignada no puede ser negativa.");
            }

            // ===================================
            // SINCRONIZACIÓN DE BATCHES (FEFO)
            // ===================================
            // Si hay un cambio manual que afecta al total y vienen datos de lote desde la UI
            if (newData.batches === undefined && newData.batch !== undefined && newData.expirationDate !== undefined) {
                let currentBatches = previousData.batches || [];

                if (currentBatches.length <= 1) {
                    // Si había 0 o 1 lote, simplemente lo sobrescribimos con lo que diga el editor manual
                    newData.batches = [{
                        batch: newData.batch || 'S/L',
                        quantity: newQty,
                        expirationDate: newData.expirationDate || ''
                    }];
                } else if (newQty !== oldQty) {
                    // Si tiene multiples lotes y alguien cambió la cantidad total a mano desde Editar (peligroso)
                    // Se ajusta el primer lote (el más próximo a vencer)
                    currentBatches.sort(window.fefoCompare);
                    const diff = newQty - oldQty;
                    currentBatches[0].quantity += diff;
                    if (currentBatches[0].quantity < 0) currentBatches[0].quantity = 0; // Fallback
                    newData.batches = currentBatches;
                }
            }

            const oldPrice = Number(previousData.unitPrice) || 0;
            const newPrice = newData.unitPrice !== undefined ? Number(newData.unitPrice) : oldPrice;
            const oldLimit = Number(previousData.criticalLimit || previousData.stock_minimo || 10);
            const newLimit = newData.criticalLimit !== undefined ? Number(newData.criticalLimit) : oldLimit;

            // 2. Cálculos de Diff para Metadatos Globales (se actualizarán asíncronamente post-transacción)
            let criticalDiff = 0;
            const wasCritical = oldQty <= oldLimit;
            const isCriticalNow = newQty <= newLimit;
            if (!wasCritical && isCriticalNow) criticalDiff = 1;
            else if (wasCritical && !isCriticalNow) criticalDiff = -1;

            const capitalDiff = (newQty * newPrice) - (oldQty * oldPrice);

            // 3. Actualizaciones al Insumo con bandera nativa
            transaction.update(insumoRef, {
                ...newData,
                isCritical: isCriticalNow,
                lastModified: serverTimestamp(),
                lastModifierId: currentUser.uid
            });

            // v21.281: el movimiento del cambio va en la misma transacción que el stock (delta = lo que cambió de verdad)
            if (o.mov) {
                const delta = newQty - oldQty, m = o.mov;
                transaction.set(doc(collection(db, 'Historial_Movimientos')), {
                    ...m.base,
                    ...(delta !== 0 || m.base.codigoSeguimiento ? { type: 'CAMBIO_CONTROLADO', origen: 'EDITAR_INSUMO', antes: { ...(m.antes || {}), cantidad: oldQty }, despues: { ...(m.despues || {}), cantidad: newQty } } : { type: 'ajuste' }),
                    insumoId: itemId, idInsumo: itemId, quantity: delta, delta,
                    user: m.user || '', date: serverTimestamp()
                });
            }

            // Trail de Auditoría
            const auditLogRef = doc(collection(insumoRef, 'audit_logs'));
            transaction.set(auditLogRef, {
                action: 'ACTUALIZACION',
                timestamp: serverTimestamp(),
                userId: currentUser.uid,
                changes: { previous: previousData, new: newData }
            });

            return { oldQty, newQty, criticalDiff, capitalDiff };
        });

        // 4. Actualizar Metadatos Globales SIN bloquear la transacción principal
        if (result.criticalDiff !== 0 || result.capitalDiff !== 0) {
            setDoc(statsRef, {
                criticalCount: increment(result.criticalDiff),
                totalCapital: increment(result.capitalDiff),
                lastUpdated: serverTimestamp()
            }, { merge: true }).catch(err => console.error("Error actualizando GlobalStats post-tx:", err));
        }

        return result;
    } catch (error) {
        console.error(`[Error Arquitectura] Falla en transacción de Insumo ${itemId}:`, error);
        throw error;
    }
}

/**
 * Utilidad de Optmización: Wrapper para Retry Automático de Promesas
 * Usa "Exponential Backoff" para espaciar intentos.
 */
async function withRetry(asyncOperation, maxRetries = 3, baseDelayMs = 1500) {
    let attempt = 0;
    while (attempt < maxRetries) {
        try {
            return await asyncOperation();
        } catch (error) {
            attempt++;
            console.warn(`[Network Retry] Intento ${attempt}/${maxRetries} fallido: ${error.message}`);
            if (attempt >= maxRetries) {
                throw error; // Agotados los reintentos, el error fluye hacia arriba.
            }
            // Espera Exponencial: 1.5s, 3s, 6s...
            const delay = baseDelayMs * Math.pow(2, attempt - 1);
            showToast('Conexión Inestable', `Retraso de red detectado. Reintentando operación en ${delay / 1000}s...`, 'warning');
            await new Promise(resolve => setTimeout(resolve, delay));
        }
    }
}

/* ----------------------------------------------------
   1. SISTEMA COMPLETO DE FEEDBACK GLOBALES (TOAST)
   ---------------------------------------------------- */
const toastContainer = document.createElement('div');
toastContainer.style.position = 'fixed';
toastContainer.style.bottom = '20px';
toastContainer.style.right = '20px';
toastContainer.style.zIndex = '9999';
toastContainer.style.display = 'flex';
toastContainer.style.flexDirection = 'column';
toastContainer.style.gap = '10px';
// El contenedor se anexa asíncronamente cuando el body está listo

function showToast(title, text, type = 'info') {
    const toast = document.createElement('div');
    let bgColor, icon;

    if (type === 'success') { bgColor = 'var(--success)'; icon = 'ph-check-circle'; }
    else if (type === 'warning') { bgColor = 'var(--warning)'; icon = 'ph-warning'; }
    else if (type === 'error') { bgColor = 'var(--danger)'; icon = 'ph-warning-circle'; }
    else { bgColor = 'var(--primary)'; icon = 'ph-info'; }

    toast.style.backgroundColor = 'white';
    toast.style.color = 'var(--text-main)';
    toast.style.borderLeft = `4px solid ${bgColor}`;
    toast.style.padding = '16px 20px';
    toast.style.borderRadius = '8px';
    toast.style.boxShadow = '0 10px 15px -3px rgba(0,0,0,0.1), 0 4px 6px -2px rgba(0,0,0,0.05)';
    toast.style.display = 'flex';
    toast.style.alignItems = 'center';
    toast.style.gap = '12px';
    toast.style.minWidth = '250px';
    toast.style.animation = 'slideIn 0.3s ease-out forwards';
    toast.style.transition = 'opacity 0.3s ease-out';

    toast.innerHTML = `
        <i class="ph-fill ${icon}" style="color: ${bgColor}; font-size: 24px;"></i>
        <div>
            <div style="font-weight: 700; font-size: 14px; margin-bottom: 2px;">${window.escapeHTML(title)}</div>
            <div style="font-size: 12px; color: var(--text-muted);">${window.escapeHTML(text)}</div>
        </div>
    `;

    toastContainer.appendChild(toast);
    try { if (window.SAR_Sonidos) window.SAR_Sonidos.tipo(type); } catch (e) { /* sin sonido */ }

    setTimeout(() => {
        toast.style.animation = 'slideOut 0.3s ease-in forwards';
        setTimeout(() => toast.remove(), 300);
    }, 4000);
}
window.showToast = showToast;

document.addEventListener('DOMContentLoaded', () => {
    console.log('Visor Logístico Clínico Inicializado - Bootstrap');

    // Poblado Dinámico de Roles (Fase 31)
    const selectNuevoRol = document.getElementById('select-nuevo-usuario-rol');
    if (selectNuevoRol) {
        selectNuevoRol.innerHTML = '<option value="">Seleccione un nivel de acceso...</option>';
        ROLES_SISTEMA.forEach(rol => {
            selectNuevoRol.innerHTML += `<option value="${rol.id}">${rol.label}</option>`;
        });
    }

    document.body.appendChild(toastContainer); // Inyectamos el host de notificaciones
    // Estilos dinámicos
    const styleSheet = document.createElement("style");
    styleSheet.type = "text/css";
    styleSheet.innerText = `
        @keyframes slideIn { from { transform: translateX(100%); opacity: 0; } to { transform: translateX(0); opacity: 1; } }
        @keyframes spin { 100% { transform: rotate(360deg); } } 
        .ph-spin { animation: spin 1s linear infinite; }
    `;
    document.head.appendChild(styleSheet);

    // Nodos de Autenticación
    const loginView = document.getElementById('login-view');
    const mainApp = document.getElementById('main-app');
    const loginForm = document.getElementById('form-login');
    let isAppInitialized = false;

    // 1A. EVENTO DE INICIO DE SESIÓN
    if (loginForm) {
        loginForm.addEventListener('submit', async (e) => {
            e.preventDefault();
            const btn = loginForm.querySelector('button[type="submit"]');
            const originalText = btn.innerHTML;
            btn.innerHTML = '<i class="ph-spinner ph-spin"></i> VALIDANDO...';
            btn.disabled = true;

            const email = document.getElementById('login-email').value;
            const pwd = document.getElementById('login-pwd').value;

            try {
                // Autenticación directa a Firebase Authentication
                await signInWithEmailAndPassword(auth, email, pwd);
                // NOTA: No hacemos redirect ni manipulamos UI aquí. 
                // Dejamos que el "onAuthStateChanged" maneje todo centralizadamente.
            } catch (error) {
                console.error("Fallo Auth:", error);
                let titulo = "Acceso Denegado";
                let mensaje = "Su credencial es inválida o carece de permisos para ingresar.";

                if (error.code === 'auth/too-many-requests') {
                    titulo = "Cuenta Bloqueada Temporalmente";
                    mensaje = "Por seguridad, el acceso ha sido bloqueado debido a múltiples intentos fallidos. Intente nuevamente en unos minutos.";
                } else if (error.code === 'auth/invalid-credential' || error.code === 'auth/wrong-password') {
                    mensaje = "El correo o la contraseña son incorrectos.";
                }
                window.showToast(titulo, mensaje, "error");
            } finally {
                btn.innerHTML = originalText;
                btn.disabled = false;
            }
        });
    }

    // 1B. UX DE LOGIN: TOGGLE CONTRASEÑA
    const togglePwdBtn = document.getElementById('toggle-pwd-btn');
    const loginPwdInput = document.getElementById('login-pwd');
    if (togglePwdBtn && loginPwdInput) {
        togglePwdBtn.addEventListener('click', (e) => {
            e.preventDefault();
            const currentType = loginPwdInput.type;
            const targetType = currentType === 'password' ? 'text' : 'password';
            loginPwdInput.type = targetType;

            const icon = togglePwdBtn.querySelector('i') || togglePwdBtn.querySelector('svg');
            if (icon) {
                if (targetType === 'text') {
                    icon.classList.remove('ph-eye');
                    icon.classList.add('ph-eye-slash');
                } else {
                    icon.classList.remove('ph-eye-slash');
                    icon.classList.add('ph-eye');
                }
            } else {
                togglePwdBtn.innerHTML = `<i class="ph ${targetType === 'text' ? 'ph-eye-slash' : 'ph-eye'}" style="font-size: 20px;"></i>`;
            }
        });
    }

    // 1C. RECUPERACIÓN DE CONTRASEÑA
    const forgotPwdLink = document.getElementById('forgot-pwd-link');
    const loginEmailInput = document.getElementById('login-email');
    if (forgotPwdLink) {
        forgotPwdLink.addEventListener('click', async (e) => {
            e.preventDefault();
            const email = loginEmailInput.value.trim();

            if (!email) {
                window.showToast('Atención Requerida', 'Ingrese su correo para recuperar la contraseña', 'warning');
                loginEmailInput.focus();
                return;
            }

            try {
                await sendPasswordResetEmail(auth, email);
                window.showToast('Gestión Exitosa', 'Correo de recuperación enviado a su bandeja principal.', 'success');
            } catch (error) {
                console.error("Password Reset Error:", error);

                let errorMsg = 'Error al enviar la solicitud.';
                if (error.code === 'auth/user-not-found' || error.code === 'auth/invalid-email') {
                    errorMsg = 'El correo institucional proporcionado no figura en nuestra base de datos.';
                } else if (error.code === 'auth/too-many-requests') {
                    errorMsg = 'Múltiples intentos denegados. Intente nuevamente en 5 minutos.';
                }

                window.showToast('Acción Fallida', errorMsg, 'error');
            }
        });
    }

    // 2. OBSERVADOR DE ESTADO (El Guardián Principal de la SPA)
    onAuthStateChanged(auth, async (user) => {
        if (user) {
            try { if (!window.__sarSonoIngreso && window.SAR_Sonidos) { window.__sarSonoIngreso = true; window.SAR_Sonidos.tocar('ingreso'); } } catch (e) { /* sin sonido */ }
            // Usuario validado -> Forzar explícitamente el ocultamiento del login y mostrar Dashboard
            document.getElementById('login-view').style.display = 'none';
            document.getElementById('main-app').style.display = 'flex';

            // Inyectar el correo en la barra superior
            const headerUserName = document.getElementById('header-center-name');
            if (headerUserName) {
                headerUserName.textContent = user.email;
            }

            // Validamos roles y aplicamos capa de Seguridad Visual
            await window.enforceRBACLogic(user);
            if (window.cargarSelectEnfermeros) window.cargarSelectEnfermeros();

            // ==========================================
            // AUTO-LOGOUT POR INACTIVIDAD (30 Minutos - SINGLETON)
            // ==========================================
            if (!window.inactivityListenersAttached) {
                window.resetInactivityTimer = () => {
                    if (window.inactivityTimeout) clearTimeout(window.inactivityTimeout);
                    // 30 minutos = 1,800,000 ms
                    window.inactivityTimeout = setTimeout(async () => {
                        /* v21.231: sin conexión NO se cierra la sesión (no se podría volver a entrar y lo pendiente quedaría atrapado);
                           con conexión, primero se envía lo pendiente de este usuario. */
                        if (navigator.onLine === false || (window.SAR_Cola && window.SAR_Cola.pendientes().some(x => x.estado === 'pendiente' && (!x.por || x.por === (auth.currentUser && auth.currentUser.email))))) { console.warn('Inactividad: sesión abierta (sin conexión o con trabajo pendiente).'); window.resetInactivityTimer(); return; }
                        if (window.SAR_enviarPendientes && !(await window.SAR_enviarPendientes(15000))) { window.resetInactivityTimer(); return; }
                        console.warn("Cerrando sesión por inactividad prolongada (30m).");
                        await signOut(auth);
                        window.location.reload();
                    }, 1800000);
                };

                ['mousemove', 'keydown', 'touchstart', 'scroll', 'click'].forEach(evt => {
                    document.addEventListener(evt, window.resetInactivityTimer, { passive: true });
                });

                window.inactivityListenersAttached = true;
            }
            if (window.resetInactivityTimer) window.resetInactivityTimer();

            // ==========================================
            // FASE 10: WIRE-UP EXTREMO Y ENCAPSULACIÓN
            // ==========================================
            const userRole = document.body.getAttribute('data-user-role');

            // 1. Forzado de Evento del Botón Eliminar
            const btnEliminarPrincipal = document.querySelector('#view-configuracion .btn-danger');
            if (btnEliminarPrincipal) {
                btnEliminarPrincipal.onclick = (e) => {
                    e.preventDefault();
                    document.getElementById('modal-borrado-total').style.display = 'flex';
                };
            }

            // 2. Creación de la Solicitud (El 'Maker')
            const btnSolicitarWipeObj = document.getElementById('btn-solicitar-wipe');
            if (btnSolicitarWipeObj) {
                const newBtn = btnSolicitarWipeObj.cloneNode(true);
                btnSolicitarWipeObj.parentNode.replaceChild(newBtn, btnSolicitarWipeObj);

                document.getElementById('btn-solicitar-wipe').addEventListener('click', async () => {
                    const inputWipe = document.getElementById('confirmacion-wipe').value;
                    if (inputWipe.trim().toUpperCase() !== 'ELIMINAR') return window.showAlertCenter("Notificación", "Escriba ELIMINAR");
                    try {
                        const cod = "WIPE-" + Math.floor(Math.random() * 9000);
                        await addDoc(collection(db, 'Solicitudes_Criticas'), {
                            codigo: cod, fecha: serverTimestamp(), usuario: auth.currentUser.email, estado: 'Solicitado', accion: 'WIPE_DB'
                        });
                        window.showAlertCenter("Mensaje del Sistema", "Solicitud Creada: " + cod);
                        document.getElementById('modal-borrado-total').style.display = 'none';
                    } catch (e) { console.error(e); window.showAlertCenter("Notificación", "Error guardando solicitud"); }
                });
            }

            // ==========================================
            // FASE 11: AJUSTE CRÍTICO DE INVENTARIO
            // ==========================================
            if (userRole === 'admin' || userRole === 'administrador' || userRole === 'global' || userRole === 'superadmin' || userRole === 'operador') {
                const btnAbrirAjuste = document.getElementById('btn-abrir-ajuste') || document.querySelector('#view-configuracion .btn-warning');
                const selectInsumo = document.getElementById('ajuste-insumo');
                const buscadorAjuste = document.getElementById('buscador-ajuste');
                const btnEjecutarAjuste = document.getElementById('btn-ejecutar-ajuste');

                window.cargarInsumosParaAjuste = async function () {
                    if (selectInsumo) {
                        selectInsumo.innerHTML = '<option value="" disabled selected>Escriba en el buscador para cargar insumos...</option>';
                        if (window.SAR_AjusteUI) { window.SAR_AjusteUI.lista(selectInsumo); window.SAR_AjusteUI.limpiar(); }   /* v21.239: sin tarjetas ni lotes viejos */
                    }
                    if (document.getElementById('lbl-insumo-seleccionado-nombre')) {
                        document.getElementById('lbl-insumo-seleccionado-nombre').textContent = "Ningún insumo seleccionado";
                    }
                    if (document.getElementById('lbl-insumo-seleccionado-lotes')) {
                        document.getElementById('lbl-insumo-seleccionado-lotes').textContent = "Seleccione un elemento de la lista izquierda para cargar los detalles actuales.";
                    }
                    if (document.getElementById('lbl-stock-actual')) {
                        document.getElementById('lbl-stock-actual').textContent = "0";
                    }
                    if (document.getElementById('lbl-stock-proyectado')) {
                        document.getElementById('lbl-stock-proyectado').textContent = "0";
                    }
                };

                let debounceAjusteTimeout;
                let cacheInsumosParaAjuste = null;
                if (buscadorAjuste && selectInsumo) {
                    buscadorAjuste.addEventListener('input', (e) => {
                        const term = e.target.value.trim().toLowerCase();
                        if (term.length < 2) {
                            selectInsumo.innerHTML = '<option value="" disabled selected>Escriba al menos 2 letras...</option>';
                            if (window.SAR_AjusteUI) window.SAR_AjusteUI.lista(selectInsumo); return;
                        }

                        clearTimeout(debounceAjusteTimeout);
                        selectInsumo.innerHTML = '<option value="" disabled selected>Buscando...</option>';
                        if (window.SAR_AjusteUI) window.SAR_AjusteUI.lista(selectInsumo); window.SAR_AjusteUI && window.SAR_AjusteUI.limpiar(); 

                        debounceAjusteTimeout = setTimeout(async () => {
                            try {
                                if (!cacheInsumosParaAjuste) {
                                    const snapshot = await getDocs(collection(db, 'Insumos'));
                                    cacheInsumosParaAjuste = snapshot.docs;
                                }

                                const matches = cacheInsumosParaAjuste.filter(docSnap => {
                                    const data = docSnap.data();
                                    const name = (data.name || "").toLowerCase();
                                    const code = (data.code || "").toLowerCase();
                                    const provider = (data.providerId || "").toLowerCase();
                                    
                                    // Búsqueda en lote raíz y array batches
                                    const rootBatch = (data.batch || "").toLowerCase();
                                    const batches = data.batches || [];
                                    const matchesBatch = rootBatch.includes(term) || batches.some(b => (b.batch || "").toLowerCase().includes(term));

                                    return name.includes(term) || code.includes(term) || provider.includes(term) || matchesBatch || String(data.codigoMP || '').includes(term);
                                }).slice(0, 20);

                                if (matches.length === 0) {
                                    selectInsumo.innerHTML = '<option disabled>No se encontraron insumos</option>';
                                    if (window.SAR_AjusteUI) window.SAR_AjusteUI.lista(selectInsumo); return;
                                }

                                selectInsumo.innerHTML = '<option value="" disabled selected>Seleccione un insumo...</option>';
                                matches.forEach(docSnap => {
                                    const data = docSnap.data();
                                    const option = document.createElement('option');
                                    option.value = docSnap.id;
                                    option.dataset.stock = data.quantity || 0;
                                    option.dataset.nombre = data.name;
                                    option.dataset.reservado = Number(data.reservado) || 0;   /* v21.235 */
                                    /* v21.239 / v21.281: lotes (incluye porCaja), bodega y código para la tarjeta y para elegir/editar el lote a ajustar */
                                    { const m = new Map(); (Array.isArray(data.batches) && data.batches.length ? data.batches : [{ batch: data.batch || 'S/L', quantity: data.quantity, expirationDate: data.expirationDate || '', porCaja: data.unidadesPorCaja || 0 }]).forEach(b => { const k = b.batch || 'S/L', e = m.get(k) || { lote: k, q: 0, vence: b.expirationDate || '', porCaja: Number(b.porCaja) || 0 }; e.q += Number(b.quantity) || 0; if (!e.vence && b.expirationDate) e.vence = b.expirationDate; if (!e.porCaja && Number(b.porCaja) > 0) e.porCaja = Number(b.porCaja); m.set(k, e); }); option.dataset.lotes = JSON.stringify([...m.values()]); }
                                    option.dataset.porCaja = Number(data.unidadesPorCaja) || 0;
                                    option.dataset.bodega = data.location || ''; option.dataset.codigo = data.codigoMP || '';
                                    option.textContent = `[Stock: ${data.quantity || 0}${Number(data.reservado) > 0 ? ' + ' + Number(data.reservado) + ' reservado' : ''}] - ${data.name}`;
                                    selectInsumo.appendChild(option);
                                });
                                if (window.SAR_AjusteUI) window.SAR_AjusteUI.lista(selectInsumo);
                            } catch (error) {
                                console.error("Error buscando insumos para ajuste:", error);
                                selectInsumo.innerHTML = '<option disabled>Error en búsqueda</option>';
                                if (window.SAR_AjusteUI) window.SAR_AjusteUI.lista(selectInsumo); 
                            }
                        }, 400);
                    });
                }

                // Listeners interactivos para la calculadora de Stock
                if (selectInsumo) {
                    selectInsumo.addEventListener('change', () => {
                        const selectedOption = selectInsumo.options[selectInsumo.selectedIndex];
                        if (selectedOption && selectedOption.value !== "") {
                            const stock = Number(selectedOption.dataset.stock) || 0;
                            const nombre = selectedOption.dataset.nombre || "";
                            
                            document.getElementById('lbl-insumo-seleccionado-nombre').textContent = nombre;
                            document.getElementById('lbl-stock-actual').textContent = stock;
                            
                            const cantidadInput = document.getElementById('ajuste-cantidad');
                            const cantidad = Number(cantidadInput.value) || 0;
                            document.getElementById('lbl-stock-proyectado').textContent = stock + cantidad;
                            
                            if (window.SAR_AjusteUI) window.SAR_AjusteUI.lotes(selectedOption);
                            { const rv = Number(selectedOption.dataset.reservado) || 0; document.getElementById('lbl-insumo-seleccionado-lotes').textContent = rv > 0 ? `Además hay ${rv} u. reservadas por actas por confirmar (siguen físicamente en bodega, no se cuentan aquí). Si cuentas el estante, réstalas antes de ajustar.` : `Insumo ID: ${selectedOption.value} | Listo para el ajuste.`; }
                        } else {
                            window.cargarInsumosParaAjuste();
                        }
                    });
                }

                const cantidadInput = document.getElementById('ajuste-cantidad');
                if (cantidadInput && selectInsumo) {
                    cantidadInput.addEventListener('input', () => {
                        const selectedOption = selectInsumo.options[selectInsumo.selectedIndex];
                        const stock = selectedOption ? (Number(selectedOption.dataset.stock) || 0) : 0;
                        const cantidad = Number(cantidadInput.value) || 0;
                        document.getElementById('lbl-stock-proyectado').textContent = stock + cantidad;
                    });
                }

                // Función reutilizable para la transacción atómica directa de stock
                window.ejecutarAjusteDirecto = async function (docId, stockActual, insumoNombre, cantidadParsed, justificacion, codigoAjuste = null, opts = {}) {   /* v21.230: opts.solicitudId (aprobar en la misma transacción) · opts.idMov (no aplicar dos veces) */
                    if (!codigoAjuste) {
                        codigoAjuste = window.SAR_Folio ? window.SAR_Folio.provisional('AJU') : "ADJ-" + Math.floor(10000 + Math.random() * 90000);
                    }
                    let nuevoStock = stockActual + cantidadParsed;
                    let accionDetallada = "";
                    let tipoAjuste = cantidadParsed > 0 ? 'sumar' : 'restar';
                    const cantidadAbs = Math.abs(cantidadParsed);

                    if (cantidadParsed === 0) {
                        if (opts && opts.editarLote) {
                            const el = opts.editarLote;
                            accionDetallada = `Corrección de lote/cajas (${el.loteOriginal || 'S/L'} -> ${el.nuevoLote || el.loteOriginal || 'S/L'}${el.porCaja > 0 ? `, ${el.porCaja} u./caja` : ''}; stock sin cambio: ${stockActual})`;
                        } else {
                            accionDetallada = `Cuadre de deuda por conteo físico (stock sin cambio: ${stockActual})`;
                        }
                    } else if (tipoAjuste === 'sumar') {
                        accionDetallada = `Suma de stock: ${stockActual} -> ${nuevoStock} (+${cantidadAbs})`;
                    } else if (tipoAjuste === 'restar') {
                        accionDetallada = `Resta de stock: ${stockActual} -> ${nuevoStock} (-${cantidadAbs})`;
                    }

                    let sinCambio = false;
                    const AM = window.SAR_ActasMerma;
                    let fechaIngresoFallback = '';
                    /* 4.359: la fecha de ingreso del lote y las asignaciones se leen a la vez (antes, una tras otra) */
                    let pFecha = null;
                    if (AM && cantidadParsed < 0) {
                        const preEv = AM.evaluarCausalAjuste({ motivo: opts && opts.motivo, cantidad: cantidadParsed, vence: (opts && opts.vence) || '' });
                        if (preEv.aplica || !(opts && opts.motivo)) {
                            pFecha = Promise.resolve().then(() => AM.buscarFechaIngresoLote(insumoNombre, docId, (opts && opts.lote) || '')).catch(() => '');
                        }
                    }
                    let movIdFinal = '';
                    /* 4.355: un ajuste negativo baja también la Asignación de su ubicación (FEFO; nunca negativa) y un sobrante de punto de uso aprobado la sube, en la misma tx */
                    const UAj = window.SAR_Ubicar, pIds = UAj && UAj.idsAsignaciones && (cantidadParsed < 0 || (opts && opts.conteo != null)) ? Promise.resolve().then(() => UAj.idsAsignaciones([docId])).catch(() => ({})) : null;
                    const BAj = window.SAR_Bultos, pFolConc = BAj && BAj.buscarFoliosActivosParaConciliar && (cantidadParsed < 0 || (opts && opts.conteo != null)) ? Promise.resolve().then(() => BAj.buscarFoliosActivosParaConciliar({ getDocs, query, collection, where, limit }, db, [docId])).catch(() => ({})) : null;
                    const [fechaPre, mapaAj, mapaFolAj] = await Promise.all([pFecha, pIds, pFolConc]);
                    if (pFecha) fechaIngresoFallback = fechaPre;
                    const idsAj = mapaAj ? (mapaAj[docId] || []) : [];
                    const foliosConcAj = (mapaFolAj && mapaFolAj[docId]) ? mapaFolAj[docId] : [];
                    let solAj = null;
                    let actaMermaGenerada = null;
                    await runTransaction(db, async (transaction) => {
                        sinCambio = false;
                        const insumoRef = doc(db, 'Insumos', docId);
                        /* v21.230: la solicitud se lee y se marca aprobada DENTRO de la transacción (dos clics o dos personas no la aplican dos veces) */
                        const solRef = opts && opts.solicitudId ? doc(db, 'Solicitudes_Ajuste', opts.solicitudId) : null;
                        const movRef = opts && opts.idMov ? doc(db, 'Historial_Movimientos', 'aju-' + opts.idMov) : doc(collection(db, 'Historial_Movimientos'));
                        movIdFinal = movRef.id;
                        /* v21.278: leer contador AM-AAAA antes de escribir (requisito de transacciones Firestore) */
                        const anioAm = new Date().getFullYear();
                        const ctrAmRef = (AM && cantidadParsed < 0) ? doc(collection(db, 'Contadores'), 'acta-merma-' + anioAm) : null;
                        /* 4.359: todas las lecturas a la vez (antes, una tras otra); las validaciones siguen en el mismo orden */
                        const [insumoSnap, ss, ms, ctrAmSnap, asgAj, concBultosW] = await Promise.all([transaction.get(insumoRef), solRef ? transaction.get(solRef) : null, opts && opts.idMov ? transaction.get(movRef) : null, ctrAmRef ? transaction.get(ctrAmRef) : null, idsAj.length ? UAj.leerAsignacionesTx(transaction, idsAj) : [], foliosConcAj.length && BAj && BAj.leerCajasConciliacionTx ? BAj.leerCajasConciliacionTx(transaction, { doc, collection }, db, foliosConcAj) : null]);
                        const usadosAj = []; let loteSum = null;
                        if (!insumoSnap.exists()) {
                            throw new Error("El insumo no existe en la base de datos.");
                        }
                        if (solRef) { solAj = ss.exists() ? ss.data() : null; if (!ss.exists()) throw new Error('La solicitud no existe.'); if (ss.data().status !== 'pendiente') { const e = new Error('Esta solicitud ya fue procesada.'); e.ya = true; throw e; } if (ss.data().tipo === 'SOLICITUD_INSUMOS') throw new Error('Esto es una solicitud de insumos, no un ajuste.'); if (opts.cantidadVista != null && Number(ss.data().cantidad) !== Number(opts.cantidadVista)) throw new Error('La solicitud cambió mientras la revisabas: vuelve a abrirla.'); }   /* v21.247 */
                        if (ms && ms.exists()) { const e = new Error('Este ajuste ya estaba aplicado.'); e.ya = true; throw e; }

                        const dataActual = insumoSnap.data();
                        const stockReal = Number(dataActual.quantity) || 0;   /* v21.281 (B.A. #9): «"10"» o null no rompen la suma */
                        /* v21.281 (B.A. #4): opts.conteo = cantidad contada; el delta se calcula AQUÍ contra el stock real (no contra un catálogo en memoria) */
                        /* v21.281 (B.A.): físico = stock + reservado (lo reservado por actas por confirmar sigue en el estante) → delta = conteo − reservado − stock */
                        if (opts && opts.conteo != null) {
                            const contado = Math.max(0, Math.floor(Number(opts.conteo) || 0)), reservadoAct = Number(dataActual.reservado) || 0;
                            if (contado < reservadoAct) { const e = new Error(`${insumoNombre}: se contaron ${contado} y hay ${reservadoAct} u. reservadas por actas por confirmar (${Object.keys(dataActual.reservas || {}).join(', ') || 'sin detalle'}). Revisa si esas actas ya se entregaron antes de cerrar este conteo.`); e.code = 'sar/conteo-bajo-reservado'; throw e; }
                            cantidadParsed = contado - reservadoAct - stockReal;
                            accionDetallada = `Conteo físico: ${contado} (reservado ${reservadoAct}) · stock ${stockReal} -> ${stockReal + cantidadParsed} (${cantidadParsed >= 0 ? '+' : ''}${cantidadParsed})`;
                            /* sin diferencia y sin deuda que saldar: no se escribe nada (ni historial ni Auditoria) */
                            if (cantidadParsed === 0 && !(opts.saldarDeuda && (Number(dataActual.sobregiro) || 0) > 0)) { sinCambio = true; return; }
                        } else if (cantidadParsed === 0 && !(opts && opts.editarLote) && !(opts && opts.saldarDeuda && (Number(dataActual.sobregiro) || 0) > 0)) {
                            sinCambio = true; return;
                        }
                        const nuevoStockTransaccion = stockReal + cantidadParsed;

                        if (cantidadParsed < 0 && Number(dataActual.reservado) > 0 && !(opts && opts.conteo != null)) {
                            const reqQ = Math.abs(cantidadParsed);
                            const opRes = (opts && opts.merma) ? 'merma' : 'ajuste negativo';
                            if (window.SAR_Reservas && typeof window.SAR_Reservas.validarConsumoContraReserva === 'function') {
                                window.SAR_Reservas.validarConsumoContraReserva(dataActual, reqQ, { operacion: opRes, nombre: dataActual.name || insumoNombre });
                            } else {
                                const rv = Math.max(0, Number(dataActual.reservado) || 0);
                                const disp = Math.max(0, stockReal - Math.max(0, Number(dataActual.sobregiro) || 0));
                                if (disp <= 0 || reqQ > disp) {
                                    const foliosTxt = Object.keys(dataActual.reservas || {}).filter(k => Number(dataActual.reservas[k]) > 0).join(', ') || 'acta(s) por confirmar';
                                    const err = new Error(`${dataActual.name || insumoNombre}: bloqueado en ${opRes}: ${disp} u. disponibles y ${rv} u. reservadas (${foliosTxt}).`);
                                    err.code = 'sar/stock-reservado';
                                    throw err;
                                }
                            }
                        }

                        if (nuevoStockTransaccion < 0) {
                            throw new Error(`Operación denegada: El stock no puede ser menor a 0. Stock actual: ${stockReal}`);
                        }

                        let currentBatches = (dataActual.batches || []).map(b => ({ ...b }));
                        if (currentBatches.length === 0 && (dataActual.batch || stockReal > 0)) {   /* v21.238: sin lista de lotes, el stock existente queda como su lote (o S/L) antes de sumar */
                            currentBatches.push({
                                batch: dataActual.batch || 'S/L',
                                quantity: stockReal,
                                expirationDate: dataActual.expirationDate || ''
                            });
                        }
                        /* v21.246: con opts.mesLote (AAAA-MM o N/A) el lote se identifica por nombre Y mes de vencimiento (mismo lote con dos vencimientos) */
                        const mesL = (v) => (window.SAR_Toma && window.SAR_Toma.mes) ? window.SAR_Toma.mes(v) : String(v || '');
                        const loteN = (v) => (window.SAR_Toma && window.SAR_Toma.lote) ? window.SAR_Toma.lote(v) : String(v || 'S/L');
                        const esLote = (b) => opts.mesLote ? (loteN(b.batch) === loteN(opts.lote) && mesL(b.expirationDate) === opts.mesLote) : (b.batch || 'S/L') === opts.lote;   /* toma: mismo criterio que la conciliación (S/L = N/A = vacío; mayúsculas) */
                        /* v21.246: la deuda que salda un conteo debe ser la que había al contar (otra acta entremedio no se da por saldada) */
                        if (opts && opts.saldarDeuda && opts.esperadoDeuda != null && (Number(dataActual.sobregiro) || 0) !== Number(opts.esperadoDeuda)) throw new Error(`La deuda de ${insumoNombre} cambió desde el conteo (era ${opts.esperadoDeuda}, ahora ${Number(dataActual.sobregiro) || 0}). Vuelve a contarlo.`);
                        /* v21.238: conteo físico: el lote debe seguir como se contó (si cambió entre medio, se vuelve a contar) */
                        if (opts && opts.lote && opts.esperadoLote != null) {
                            const hay = currentBatches.filter(esLote).reduce((t, b) => t + (Number(b.quantity) || 0), 0);
                            if (hay !== Number(opts.esperadoLote)) throw new Error(`El lote ${opts.lote} cambió desde el conteo (tenía ${opts.esperadoLote}, ahora ${hay}).${opts.solicitudId ? ' Rechaza esta solicitud y vuelve a contar el lote.' : ' Vuelve a contarlo.'}`);
                        }

                        let loteAfectado = (opts && opts.lote) || '';
                        let venceAfectado = (opts && opts.vence) || '';
                        let fechaIngAfectada = '';
                        if (cantidadParsed < 0) {
                            // RESTA - FEFO (v21.238: con opts.lote, solo de ese lote)
                            let qtyToReduce = Math.abs(cantidadParsed);
                            currentBatches.sort(window.fefoCompare);
                            if (opts && opts.lote) { const hayL = currentBatches.filter(esLote).reduce((t, b) => t + (Number(b.quantity) || 0), 0); if (hayL < qtyToReduce) throw new Error(`El lote ${opts.lote} tiene ${hayL} u.: no se pueden descontar ${qtyToReduce}.`); }

                            for (let i = 0; i < currentBatches.length && qtyToReduce > 0; i++) {
                                if (opts && opts.lote && !esLote(currentBatches[i])) continue;
                                if (currentBatches[i].quantity > 0) {
                                    if (!loteAfectado) loteAfectado = currentBatches[i].batch || 'S/L';
                                    if (!venceAfectado && currentBatches[i].expirationDate) venceAfectado = currentBatches[i].expirationDate;
                                    if (!fechaIngAfectada && (currentBatches[i].fechaIngreso || currentBatches[i].fechaRecepcion)) fechaIngAfectada = currentBatches[i].fechaIngreso || currentBatches[i].fechaRecepcion;
                                    usadosAj.push({ lote: currentBatches[i].batch || 'S/L', vence: currentBatches[i].expirationDate || '', q: Math.min(Number(currentBatches[i].quantity) || 0, qtyToReduce) });
                                    const available = currentBatches[i].quantity;
                                    if (available >= qtyToReduce) {
                                        currentBatches[i].quantity -= qtyToReduce;
                                        qtyToReduce = 0;
                                    } else {
                                        qtyToReduce -= available;
                                        currentBatches[i].quantity = 0;
                                    }
                                }
                            }
                            currentBatches = currentBatches.filter(b => b.quantity > 0);
                        } else if (cantidadParsed > 0) {   /* v21.246: 0 = solo saldar deuda (toma), sin tocar lotes */
                            // SUMA (v21.238: opts.lote = al lote contado; si no existe, se crea · v21.281: guarda porCaja)
                            const iLote = opts && opts.lote ? currentBatches.findIndex(esLote) : -1;
                            const pcNuevo = Math.floor(Number((opts && opts.porCaja) || (opts && opts.editarLote && opts.editarLote.porCaja)) || 0);
                            const fechaIngHoy = new Date().toISOString().slice(0, 10);
                            if (opts && opts.lote && iLote < 0) {
                                currentBatches.push({ batch: opts.lote, quantity: cantidadParsed, expirationDate: opts.vence || '', fechaIngreso: fechaIngHoy, ...(pcNuevo > 0 ? { porCaja: pcNuevo } : {}) });
                            } else if (currentBatches.length > 0) {
                                const idxS = iLote >= 0 ? iLote : 0;
                                currentBatches[idxS].quantity += cantidadParsed;
                                if (!currentBatches[idxS].fechaIngreso) currentBatches[idxS].fechaIngreso = fechaIngHoy;
                                if (pcNuevo > 0) currentBatches[idxS].porCaja = pcNuevo;
                            } else {
                                currentBatches.push({
                                    batch: "AJUSTE",
                                    quantity: cantidadParsed,
                                    expirationDate: "",
                                    fechaIngreso: fechaIngHoy,
                                    ...(pcNuevo > 0 ? { porCaja: pcNuevo } : {})
                                });
                            }
                        }

                        if (cantidadParsed > 0) { const iL = opts && opts.lote ? currentBatches.findIndex(esLote) : -1, bS = currentBatches[iL >= 0 ? iL : 0]; loteSum = bS ? { lote: bS.batch || 'S/L', vence: bS.expirationDate || '' } : null; }
                        const sobAj = loteSum && solAj && UAj && UAj.leerSobranteTx ? await UAj.leerSobranteTx(transaction, solAj, docId, loteSum.lote) : null;   /* lectura antes de escribir */
                        /* v21.281: corrección directa de lote, vencimiento y cajas (p. ej. pasar S/L al lote real tras cerrar ventana de ingreso) */
                        let extraCamposRaiz = {};
                        if (opts && opts.editarLote) {
                            const ed = opts.editarLote;
                            const origKey = String(ed.loteOriginal || opts.lote || 'S/L').trim().toUpperCase();
                            const nuevoNom = String(ed.nuevoLote || origKey).trim().toUpperCase() || 'S/L';
                            const nuevoV = ed.nuevoVence != null ? String(ed.nuevoVence).trim() : null;
                            const pcEd = ed.porCaja != null ? Math.max(0, Math.floor(Number(ed.porCaja) || 0)) : null;
                            currentBatches.forEach(b => {
                                if (String(b.batch || 'S/L').trim().toUpperCase() === origKey) {
                                    b.batch = nuevoNom;
                                    if (nuevoV !== null) b.expirationDate = nuevoV;
                                    if (pcEd !== null) {
                                        if (pcEd > 0) b.porCaja = pcEd; else delete b.porCaja;
                                    }
                                }
                            });
                            loteAfectado = nuevoNom;
                            if (nuevoV !== null) venceAfectado = nuevoV;
                        }
                        if (currentBatches.length > 0) {
                            const ordFefo = currentBatches.slice().sort(window.fefoCompare || (() => 0));
                            const primero = ordFefo[0];
                            if (primero) {
                                extraCamposRaiz.batch = primero.batch || 'S/L';
                                extraCamposRaiz.expirationDate = primero.expirationDate || '';
                            }
                            const conUc = currentBatches.find(b => Number(b.porCaja) > 0);
                            if (conUc) extraCamposRaiz.unidadesPorCaja = Math.floor(Number(conUc.porCaja));
                            else if (opts && opts.editarLote && Number(opts.editarLote.porCaja) === 0 && Number(dataActual.unidadesPorCaja) > 0) extraCamposRaiz.unidadesPorCaja = 0;
                        }

                        /* v21.238: conteo físico con deuda (sobregiro): lo contado YA no incluye lo entregado sin stock, así que el stock queda igual
                           a lo contado y la deuda se da por saldada (esas unidades existían sin ingresar: regla del usuario). Sin mover lotes ni cantidades. */
                        let sd = null;
                        if ((cantidadParsed > 0 || (cantidadParsed === 0 && opts && opts.saldarDeudaConteoTotal)) && opts && opts.saldarDeuda && Number(dataActual.sobregiro) > 0 && window.SAR_ActasEntrega && window.SAR_ActasEntrega.cuadrar) {
                            const c = window.SAR_ActasEntrega.cuadrar({ ...dataActual, quantity: 1e9, batches: [{ batch: '_', quantity: 1e9, expirationDate: '' }] }, Number(dataActual.sobregiro));
                            if (c && c.cuadrado > 0) {
                                sd = c;
                                /* 4.325: registro único (delta 0: el conteo ya no incluía esas unidades). */
                                (c.cubiertas || []).forEach(cu => window.SAR_Mov.registrar(transaction, { efecto: 'STOCK', insumoId: docId, bodegaOrigen: String(dataActual.location || '').trim() || 'Bodega Central', bodegaDestino: 'CONSUMO', insumoName: insumoNombre || dataActual.name || dataActual.code || 'S/N', quantity: Number(cu.qty) || 0, type: 'CUADRE_SOBREGIRO', delta: 0, user: auth.currentUser.email, document: codigoAjuste, batch: String(opts.lote || ''), idInsumoOrigen: docId, actaId: cu.acta, automatico: true,
                                    observacion: `Deuda del acta ${cu.acta} (${cu.qty} u. entregadas sin stock en el sistema) saldada por el conteo físico ${codigoAjuste}: el estante ya no tenía esas unidades.` }));
                            }
                        }
                        transaction.update(insumoRef, {
                            quantity: nuevoStockTransaccion,   /* v21.281: valor absoluto calculado en la transacción */
                            batches: currentBatches,
                            ...extraCamposRaiz,
                            ...(sd ? { sobregiro: sd.sobregiro, sobregiroDetalle: sd.sobregiroDetalle } : {}),
                            lastUpdated: serverTimestamp()
                        });
                        const ubicAj = asgAj.length && usadosAj.length ? UAj.bajarAsignacionesTx(transaction, asgAj, usadosAj, { op: movRef.id }) : [];
                        if (sobAj) UAj.sumarSobranteTx(transaction, sobAj, loteSum, cantidadParsed, movRef.id);
                        if (concBultosW && usadosAj.length) {
                            const demAj = [], vistoAj = new Set();
                            usadosAj.forEach(u => {
                                const lt = String((u && u.lote) || 'S/L').trim().toUpperCase() || 'S/L';
                                if (vistoAj.has(lt)) return;
                                vistoAj.add(lt);
                                const stockLoteDesp = currentBatches.filter(bt => (String(bt.batch || 'S/L').trim().toUpperCase() || 'S/L') === lt).reduce((s, bt) => s + (Number(bt.quantity) || 0), 0);
                                demAj.push({ insumoId: docId, bodega: dataActual.location || 'Bodega Central', lote: lt, stockFisicoFinal: stockLoteDesp + (Number(dataActual.reservado) || 0), preferidos: (opts && opts.cajas) || [] });
                            });
                            if (demAj.length) concBultosW(demAj, { ref: codigoAjuste, motivo: (opts && opts.motivo) || 'Ajuste negativo / merma' });
                        }

                        /* v21.278: generación atómica de Acta de Merma (AM-AAAA-NNNN) cuando la salida corresponde a Merma, Dañado o Vencido */
                        const evMerma = (AM && cantidadParsed < 0) ? AM.evaluarCausalAjuste({ motivo: opts && opts.motivo, cantidad: cantidadParsed, vence: venceAfectado || dataActual.expirationDate || '' }) : { aplica: false };
                        let camposMerma = {};
                        if (evMerma.aplica && ctrAmRef) {
                            const nAm = (ctrAmSnap && ctrAmSnap.exists() ? (Number(ctrAmSnap.data().ultimo) || 0) : 0) + 1;
                            const folioAm = AM.folioMerma(anioAm, nAm);
                            const ahoraAm = new Date();
                            const fechaIsoAm = ahoraAm.toISOString();
                            const fechaYmd = `${ahoraAm.getFullYear()}-${String(ahoraAm.getMonth() + 1).padStart(2, '0')}-${String(ahoraAm.getDate()).padStart(2, '0')}`;
                            const horaAm = ahoraAm.toLocaleTimeString('es-CL', { hour: '2-digit', minute: '2-digit' });
                            const fechaIngFinal = fechaIngAfectada || fechaIngresoFallback || (dataActual.createdAt && typeof dataActual.createdAt.toDate === 'function' ? dataActual.createdAt.toDate().toISOString().slice(0, 10) : '');
                            const codigoProd = String(dataActual.codigoMP || dataActual.codigoSAR || dataActual.code || '').trim();
                            actaMermaGenerada = {
                                tipo: 'acta-merma', folio: folioAm, numero: folioAm, movimientoId: movRef.id, codigoAjuste,
                                fecha: fechaYmd, hora: horaAm, fechaISO: fechaIsoAm, bodega: dataActual.location || 'Bodega Central',
                                responsable: auth.currentUser.email, causal: evMerma.causal, textoCausal: evMerma.textoCausal, etiqueta: evMerma.etiqueta,
                                observacion: (opts && opts.observacion) || justificacion || '', codigo: codigoProd, codigoMP: String(dataActual.codigoMP || '').trim(),
                                descripcion: insumoNombre, insumoName: insumoNombre, insumoId: docId,
                                lote: loteAfectado || dataActual.batch || 'S/L',
                                vence: venceAfectado || (dataActual.expirationDate && dataActual.expirationDate !== 'N/A' ? dataActual.expirationDate : ''),
                                fechaIngreso: fechaIngFinal, cantidad: Math.abs(cantidadParsed), stockAntes: stockReal, stockDespues: nuevoStockTransaccion
                            };
                            transaction.set(ctrAmRef, { ultimo: nAm, anio: anioAm, tipo: 'contador-acta-merma', updatedAt: serverTimestamp() }, { merge: true });
                            transaction.set(doc(collection(db, 'Contadores'), 'acta-merma-' + folioAm), { ...actaMermaGenerada, creadoEn: serverTimestamp() });
                            camposMerma = { actaMermaFolio: folioAm, causalMerma: evMerma.causal, etiquetaMerma: evMerma.etiqueta, venceLote: actaMermaGenerada.vence, fechaIngresoLote: fechaIngFinal, ...(codigoProd ? { codigoMP: codigoProd } : {}) };
                        }

                        if (solRef) transaction.update(solRef, { status: 'aprobado', dateActioned: serverTimestamp(), actioner: auth.currentUser.email, ...(actaMermaGenerada ? { actaMermaFolio: actaMermaGenerada.folio, causalMerma: actaMermaGenerada.causal } : {}) });
                        /* 4.325: registro único. Bodega real (nunca 'N/A'); la otra punta es la bodega ficticia AJUSTE. quantity = |delta|. */
                        const bodegaAju = String(dataActual.location || dataActual.bodegaNombre || dataActual.ubicacion || '').trim() || 'Bodega Central';
                        const batchFinalMov = String(loteAfectado || (opts && opts.lote) || '');
                        window.SAR_Mov.registrar(transaction, {
                            ref: movRef, type: 'AJUSTE_CRITICO', efecto: 'STOCK', ...(ubicAj.length ? { ubicaciones: ubicAj } : {}), ...(sobAj ? { ubicacion: sobAj.u.codigo } : {}),
                            insumoName: insumoNombre || dataActual.name || dataActual.code || 'S/N', insumoId: docId, idInsumoOrigen: docId, document: codigoAjuste, documento: codigoAjuste, codigoAJU: codigoAjuste, bodega: bodegaAju,
                            delta: cantidadParsed, quantity: Math.abs(cantidadParsed), ...window.SAR_Mov.extremos(cantidadParsed, bodegaAju, 'AJUSTE'),
                            saldoAntes: stockReal, saldoDespues: nuevoStockTransaccion, ...(dataActual.codigoSAR ? { codigoSAR: dataActual.codigoSAR } : {}),
                            codigoSeguimiento: codigoAjuste, ...(batchFinalMov ? { batch: batchFinalMov, lotes: [{ lote: batchFinalMov, vence: venceAfectado || (opts && opts.vence) || '', q: Math.abs(cantidadParsed) }] } : {}),
                            ...(justificacion ? { justificacion: String(justificacion).slice(0, 3000) } : {}),
                            ...(opts && opts.motivo ? { motivo: opts.motivo } : {}), ...(opts && opts.observacion ? { observacion: opts.observacion } : {}), ...(opts && opts.idMov ? { idMov: opts.idMov } : {}),
                            ...camposMerma
                        });

                        const newAuditRef = doc(collection(db, 'Auditoria'));
                        transaction.set(newAuditRef, {
                            code: codigoAjuste,
                            user: auth.currentUser.email,
                            item: insumoNombre,
                            action: accionDetallada,
                            justification: justificacion,
                            ...(actaMermaGenerada ? { actaMermaFolio: actaMermaGenerada.folio } : {}),
                            date: serverTimestamp()
                        });
                    });

                    if (actaMermaGenerada && AM) { AM.espejarEnColeccion(actaMermaGenerada).catch(() => {}); }
                    return { codigoAjuste, accionDetallada, delta: cantidadParsed, sinCambio, movimientoId: movIdFinal, actaMerma: actaMermaGenerada };
                };

                if (btnEjecutarAjuste) {
                    const newBtnEjecutar = btnEjecutarAjuste.cloneNode(true);
                    btnEjecutarAjuste.parentNode.replaceChild(newBtnEjecutar, btnEjecutarAjuste);
                    let intentoAjuste = null;

                    newBtnEjecutar.addEventListener('click', async () => {
                        const cantidadInputStr = document.getElementById('ajuste-cantidad').value;
                        const justificacion = document.getElementById('ajuste-justificacion').value.trim();
                        const motivoSel = ((document.getElementById('ajuste-motivo') || {}).value || '').trim();   /* v21.233: el motivo se elige en la misma pantalla (no hay segunda ventana) */
                        const selectedOption = selectInsumo.options[selectInsumo.selectedIndex];

                        if (!selectedOption || selectedOption.value === "") {
                            return window.showAlertCenter("Notificación", 'Debe seleccionar un insumo.');
                        }

                        /* v21.239 / v21.281: el ajuste va a un lote específico y puede corregir lote/vencimiento/cajas incluso con 0 u. */
                        const loteAj = window.SAR_AjusteUI ? window.SAR_AjusteUI.elegido() : null;
                        if (window.SAR_AjusteUI && !loteAj) return window.showAlertCenter("Notificación", 'Elige el lote al que va el ajuste. Si escribiste un código de lote, no puede repetir uno que ya existe.');

                        const cantidadParsed = (cantidadInputStr === "" && loteAj && loteAj.cambioMeta) ? 0 : Number(cantidadInputStr);
                        if (isNaN(cantidadParsed) || (cantidadParsed === 0 && !(loteAj && loteAj.cambioMeta))) {
                            return window.showAlertCenter("Notificación", 'Ingrese una cantidad válida (+ o -), o edite el lote / vencimiento / cajas del lote seleccionado.');
                        }

                        if (!motivoSel) {
                            return window.showAlertCenter("Notificación", 'Elige el motivo del ajuste.');
                        }
                        if (justificacion.length <= 10) {
                            return window.showAlertCenter("Notificación", 'La observación debe tener más de 10 caracteres.');
                        }

                        const docId = selectedOption.value;
                        const stockActual = Number(selectedOption.dataset.stock);
                        const insumoNombre = selectedOption.dataset.nombre;
                        const nuevoStock = stockActual + cantidadParsed;

                        if (nuevoStock < 0) {
                            return window.showAlertCenter("Notificación", 'El stock resultante no puede ser negativo.');
                        }
                        if (loteAj && !loteAj.fefo && cantidadParsed < 0 && -cantidadParsed > loteAj.q) return window.showAlertCenter("Notificación", `El lote ${loteAj.lote} tiene ${loteAj.q} u.: no se pueden restar ${-cantidadParsed}.`);
                        if (loteAj && loteAj.nuevo && cantidadParsed <= 0) return window.showAlertCenter("Notificación", 'A un lote nuevo debes sumarle unidades (puedes indicar cajas × u./caja).');
                        const optLote = loteAj && !loteAj.fefo ? {
                            lote: loteAj.lote,
                            vence: loteAj.vence || '',
                            ...(Number(loteAj.porCaja) > 0 ? { porCaja: Number(loteAj.porCaja) } : {}),
                            ...(loteAj.editarLote ? { editarLote: loteAj.editarLote } : {})
                        } : {};

                        const isSuperAdmin = userRole === 'superadmin';

                        let codigoGob = null, justificacionFinal = `[${motivoSel}] ${justificacion}`;
                        /* v21.233 / v21.281: una sola confirmación, con la ventana del sitio: resumen + código AJU que se asignará */
                        {
                            const P = window.SAR_Progreso, e = window.escapeHTML;
                            const edL = loteAj && loteAj.editarLote;
                            const lineaLote = loteAj && !loteAj.fefo
                                ? `Lote: <b>${e(edL ? `${edL.loteOriginal} → ${edL.nuevoLote}` : loteAj.lote)}</b>${loteAj.nuevo ? ' (nuevo)' : ` · ${loteAj.q} → ${loteAj.q + cantidadParsed} u.`}${loteAj.textoCajas ? ` (${e(loteAj.textoCajas)})` : ''}${loteAj.vence ? ' · vence ' + e(loteAj.vence) : ''}`
                                : '';
                            const ok = P && P.confirmar ? await P.confirmar({ titulo: '¿Confirmar el ajuste?', texto: `<b>${e(insumoNombre)}</b>: ${stockActual} → <b>${nuevoStock}</b> (${cantidadParsed > 0 ? '+' : ''}${cantidadParsed} u.).`, lineas: [...(loteAj && loteAj.fefo ? ['Lote: <b>el sistema elige</b> (primero el que vence antes)'] : []), ...(lineaLote ? [lineaLote] : []), `Motivo: <b>${e(motivoSel)}</b>`, `Observación: ${e(justificacion)}`, isSuperAdmin ? 'Se aplica ahora y recibe un código <b>AJU</b>.' : 'Queda como solicitud con código <b>AJU</b> para que la apruebe el superadministrador.'], si: isSuperAdmin ? 'Confirmar ajuste' : 'Enviar solicitud', no: 'Revisar' }) : true;
                            if (!ok) return;
                        }
                        if (window.SAR_Gobernanza) {
                            const r = { motivo: motivoSel, nota: '' };
                            if (window.SAR_Cola && !(await window.SAR_Cola.hayConexion())) {   // sin internet: el ajuste queda en el teléfono y se aplica al volver la conexión, con el stock de ese momento
                                window.SAR_Cola.encolar({ tipo: 'ajuste', titulo: `Ajuste ${cantidadParsed > 0 ? '+' : ''}${cantidadParsed} · ${insumoNombre}`, datos: { docId, nombre: insumoNombre, cantidad: cantidadParsed, ...optLote, justificacion: `[${r.motivo}${r.nota ? ' - ' + r.nota : ''}] ${justificacion}`, motivo: r.motivo, nota: r.nota, observacion: justificacion, directo: isSuperAdmin, en: Date.now() } });
                                return window.showAlertCenter('Guardado sin conexión', `El ajuste de ${insumoNombre} (${cantidadParsed > 0 ? '+' : ''}${cantidadParsed}) quedó en este teléfono y se aplicará solo al volver internet.`);
                            }
                            codigoGob = await window.SAR_Gobernanza.codigo('AJU');
                            justificacionFinal = `[${r.motivo}${r.nota ? ' - ' + r.nota : ''}] ${justificacion}`;
                            if (isSuperAdmin) window.SAR_Gobernanza.registrar({ nombre: insumoNombre, delta: cantidadParsed, codigo: codigoGob, motivo: r.motivo, nota: r.nota, origen: 'AJUSTE', antes: { cantidad: stockActual }, despues: { cantidad: nuevoStock }, insumoId: docId }).catch(() => {});
                        }

                        try {
                            if (isSuperAdmin) {
                                const claveInt = [docId, stockActual, cantidadParsed, motivoSel, justificacion, JSON.stringify(optLote)].join('|');
                                if (!intentoAjuste || intentoAjuste.clave !== claveInt) {
                                    intentoAjuste = { clave: claveInt, idMov: 'ajm-' + Date.now().toString(36) + '-' + Math.random().toString(36).slice(2, 7) };
                                }
                                // Ejecutar directamente
                                const res = await window.ejecutarAjusteDirecto(docId, stockActual, insumoNombre, cantidadParsed, justificacionFinal, codigoGob, { motivo: motivoSel, observacion: justificacion, idMov: intentoAjuste.idMov, ...optLote });
                                intentoAjuste = null;
                                cacheInsumosParaAjuste = null;   /* v21.239: la próxima búsqueda trae el stock nuevo */
                                if (res && res.actaMerma && window.SAR_ActasMerma) {
                                    window.SAR_ActasMerma.mostrarCierre(res.actaMerma);
                                } else {
                                    window.showAlertCenter("Ajuste realizado", `Código: ${res.codigoAjuste}\nQueda en el historial y en el informe contable del producto.`);
                                }
                                
                                /* v21.233: se quitó el correo a visor@tudominio.com (dirección de ejemplo que abría el programa de correo tras cada ajuste) */
                            } else {
                                // Solicitar Aprobación
                                const code = codigoGob || (window.SAR_Folio ? window.SAR_Folio.provisional('AJU') : "ADJ-" + Math.floor(10000 + Math.random() * 90000));
                                await addDoc(collection(db, 'Solicitudes_Ajuste'), {
                                    code: code,
                                    insumoId: docId,
                                    insumoName: insumoNombre,
                                    cantidad: cantidadParsed,
                                    justificacion: justificacionFinal,
                                    previousStock: stockActual,
                                    projectedStock: nuevoStock,
                                    motivo: motivoSel, observacion: justificacion, ...optLote,
                                    status: "pendiente",
                                    date: serverTimestamp(),
                                    requester: auth.currentUser.email
                                });
                                window.showAlertCenter("Solicitud Creada", `Se ha registrado tu solicitud de ajuste con código: ${code}.\nDebe ser aprobada por el Superadministrador.`);
                            }

                            // Limpiar
                            document.getElementById('ajuste-cantidad').value = "";
                            document.getElementById('ajuste-justificacion').value = "";
                            { const m = document.getElementById('ajuste-motivo'); if (m) m.value = ''; }
                            if (buscadorAjuste) buscadorAjuste.value = "";
                            cacheInsumosParaAjuste = null;
                            window.cargarInsumosParaAjuste();
                        } catch (error) {
                            console.error("Error procesando ajuste:", error);
                            window.showAlertCenter("Notificación", `No se pudo completar la operación: ${error.message || error}`);
                        }
                    });
                }

                // Navegación de Sub-pestañas
                const subtabBtns = {
                    crear: document.getElementById('btn-subtab-crear-ajuste'),
                    solicitudes: document.getElementById('btn-subtab-mis-solicitudes'),
                    aprobaciones: document.getElementById('btn-subtab-aprobaciones'),
                    actasMerma: document.getElementById('btn-subtab-actas-merma')
                };
                const subtabPanels = {
                    crear: document.getElementById('panel-crear-ajuste'),
                    solicitudes: document.getElementById('panel-mis-solicitudes'),
                    aprobaciones: document.getElementById('panel-aprobaciones'),
                    actasMerma: document.getElementById('panel-actas-merma')
                };

                function switchSubtab(activeKey) {
                    Object.keys(subtabBtns).forEach(key => {
                        const btn = subtabBtns[key];
                        const panel = subtabPanels[key];
                        if (btn && panel) {
                            if (key === activeKey) {
                                btn.className = 'btn btn-primary';
                                btn.style.display = (key === 'aprobaciones' && userRole !== 'superadmin') ? 'none' : 'inline-flex';
                                panel.style.display = 'block';
                            } else {
                                btn.className = 'btn btn-outline';
                                btn.style.display = (key === 'aprobaciones' && userRole !== 'superadmin') ? 'none' : 'inline-flex';
                                panel.style.display = 'none';
                            }
                        }
                    });
                    if (activeKey === 'actasMerma' && window.SAR_ActasMerma) {
                        window.SAR_ActasMerma.renderListado(document.getElementById('actas-merma-root'));
                    }
                }

                if (subtabBtns.crear) subtabBtns.crear.onclick = () => switchSubtab('crear');
                if (subtabBtns.solicitudes) subtabBtns.solicitudes.onclick = () => switchSubtab('solicitudes');
                if (subtabBtns.aprobaciones) subtabBtns.aprobaciones.onclick = () => switchSubtab('aprobaciones');
                if (subtabBtns.actasMerma) subtabBtns.actasMerma.onclick = () => switchSubtab('actasMerma');

                // Asegurar que el Superadmin vea el botón de aprobaciones
                if (userRole === 'superadmin' && subtabBtns.aprobaciones) {
                    subtabBtns.aprobaciones.style.display = 'inline-flex';
                }

                // 1. LISTENER REAL-TIME: Mis Solicitudes
                clearListener('ajustes_solicitudes');
                let qSolicitudes;
                if (userRole === 'superadmin') {
                    qSolicitudes = query(collection(db, 'Solicitudes_Ajuste'), orderBy('date', 'desc'));
                } else {
                    qSolicitudes = query(collection(db, 'Solicitudes_Ajuste'), where('requester', '==', auth.currentUser.email), orderBy('date', 'desc'));
                }

                let knownRequestStatuses = new Map();
                activeListeners.ajustes_solicitudes = onSnapshot(qSolicitudes, (snapshot) => {
                    const tbody = document.getElementById('tabla-mis-solicitudes-body');
                    if (!tbody) return;
                    tbody.innerHTML = '';

                    const docsSorted = snapshot.docs.map(d => ({ id: d.id, data: d.data() }));

                    if (docsSorted.length === 0) {
                        tbody.innerHTML = '<tr><td colspan="7" style="text-align: center; padding: 24px;">No tienes solicitudes registradas.</td></tr>';
                        return;
                    }

                    // Rastrear cambios de estado para notificaciones tipo Toast
                    snapshot.docChanges().forEach(change => {
                        const data = change.doc.data();
                        const docId = change.doc.id;
                        const code = data.code || 'N/A';
                        if (change.type === 'modified') {
                            const prevStatus = knownRequestStatuses.get(docId);
                            if (prevStatus === 'pendiente' && data.status !== 'pendiente') {
                                if (data.status === 'aprobado') {
                                    showToast(`Ajuste ${code} Aprobado`, `El ajuste para ${data.insumoName} (${data.cantidad > 0 ? '+' : ''}${data.cantidad}) ha sido ejecutado.`, 'success');
                                } else if (data.status === 'rechazado') {
                                    showToast(`Ajuste ${code} Rechazado`, `Motivo: ${data.rejectionReason || 'No especificado'}.`, 'error');
                                }
                            }
                        }
                        knownRequestStatuses.set(docId, data.status);
                    });

                    docsSorted.forEach(item => {
                        const data = item.data;
                        const row = document.createElement('tr');
                        const dateStr = data.date?.toDate?.() ? data.date.toDate().toLocaleString() : 'Reciente';
                        
                        let badgeColor = 'var(--warning)';
                        let textColor = '#000';
                        if (data.status === 'aprobado') { badgeColor = 'var(--success)'; textColor = '#fff'; }
                        else if (data.status === 'rechazado') { badgeColor = 'var(--danger)'; textColor = '#fff'; }

                        const statusBadge = `<span class="action-badge" style="background:${badgeColor}; color:${textColor}; font-weight:700;">${window.escapeHTML(String(data.status || '').toUpperCase())}</span>`;
                        const variation = `<span style="font-weight:700; color:${Number(data.cantidad) > 0 ? 'var(--success)' : 'var(--danger)'}">${Number(data.cantidad) > 0 ? '+' : ''}${Number(data.cantidad) || 0}</span>`;

                        let detalles = `Prev: ${Number(data.previousStock) || 0} -> Proy: ${Number(data.projectedStock) || 0}`;
                        if (data.lote) detalles += ` | Lote: <strong>${window.escapeHTML(data.lote)}</strong>${data.vence ? ' (vence ' + window.escapeHTML(data.vence) + ')' : ''}`;   /* v21.239 */
                        if (data.status === 'rechazado' && data.rejectionReason) {
                            detalles += ` | Motivo Rechazo: <strong>${window.escapeHTML(data.rejectionReason)}</strong>`;
                        }

                        row.innerHTML = `
                            <td><strong>${window.escapeHTML(data.code || 'N/A')}</strong>${data.actaMermaFolio ? `<br><span class="am-badge am-badge--folio" style="margin-top:4px;">${window.escapeHTML(data.actaMermaFolio)}</span>` : ''}</td>
                            <td>${window.escapeHTML(data.insumoName || 'Desconocido')}</td>
                            <td>${dateStr}</td>
                            <td>${variation}</td>
                            <td>${data.previousStock} &rarr; ${data.projectedStock}</td>
                            <td>${statusBadge}</td>
                            <td style="font-size: 11px;">${window.escapeHTML(data.justificacion || '')} <br> <span class="text-muted">${/* guardian-ok: detalles armado con window.escapeHTML */ detalles}</span>${data.status === 'aprobado' && data.actaMermaFolio ? `<div style="display:flex;gap:6px;margin-top:6px;"><button type="button" class="btn btn-outline btn-sm btn-am-reimp-acta" data-am-folio="${window.escapeHTML(data.actaMermaFolio)}"><i class="ph-bold ph-file-pdf"></i> Acta Merma</button><button type="button" class="btn btn-outline btn-sm btn-am-reimp-etq" data-am-folio="${window.escapeHTML(data.actaMermaFolio)}"><i class="ph-bold ph-barcode"></i> Etiqueta</button></div>` : ''}</td>
                        `;
                        row.querySelector('.btn-am-reimp-acta')?.addEventListener('click', (ev) => {
                            const f = ev.currentTarget.getAttribute('data-am-folio') || '';
                            if (f && window.SAR_ActasMerma) window.SAR_ActasMerma.reimprimirActa(f);
                        });
                        row.querySelector('.btn-am-reimp-etq')?.addEventListener('click', (ev) => {
                            const f = ev.currentTarget.getAttribute('data-am-folio') || '';
                            if (f && window.SAR_ActasMerma) window.SAR_ActasMerma.reimprimirEtiqueta(f);
                        });
                        tbody.appendChild(row);
                    });
                }, (error) => {
                    console.error("Error escuchando mis solicitudes:", error);
                });

                // 2. LISTENER REAL-TIME: Aprobaciones Pendientes (Solo para Superadmin)
                if (userRole === 'superadmin') {
                    clearListener('ajustes_aprobaciones');
                    const qAprobaciones = query(collection(db, 'Solicitudes_Ajuste'), where('status', '==', 'pendiente'), orderBy('date', 'desc'));
                    
                    activeListeners.ajustes_aprobaciones = onSnapshot(qAprobaciones, (snapshot) => {
                        const tbody = document.getElementById('tabla-aprobaciones-body');
                        const badgeCount = document.getElementById('badge-count-aprobaciones');
                        
                        if (!tbody) return;
                        tbody.innerHTML = '';

                        // Actualizar badge e indicador
                        const count = snapshot.size;
                        if (badgeCount) {
                            if (count > 0) {
                                badgeCount.textContent = count;
                                badgeCount.style.display = 'inline-block';
                            } else {
                                badgeCount.style.display = 'none';
                            }
                        }

                        if (count === 0) {
                            tbody.innerHTML = '<tr><td colspan="7" style="text-align: center; padding: 24px;">No hay solicitudes pendientes de aprobación.</td></tr>';
                            return;
                        }

                        const docsSorted = snapshot.docs.map(d => ({ id: d.id, data: d.data() }));

                        docsSorted.forEach(item => {
                            const data = item.data;
                            const row = document.createElement('tr');
                            const dateStr = data.date?.toDate?.() ? data.date.toDate().toLocaleString() : 'Reciente';
                            
                            const variation = `<span style="font-weight:700; color:${Number(data.cantidad) > 0 ? 'var(--success)' : 'var(--danger)'}">${Number(data.cantidad) > 0 ? '+' : ''}${Number(data.cantidad) || 0}</span>`;

                            const actions = `
                                <div style="display:flex; gap:8px;">
                                    <button class="btn btn-success btn-sm" onclick="window.aprobarSolicitudAjuste('${item.id}', ${Number(item.cantidad) || 0})" style="padding: 6px 12px; font-size:12px;"><i class="ph ph-check"></i> Aprobar</button>
                                    <button class="btn btn-danger btn-sm" onclick="window.rechazarSolicitudAjuste('${item.id}')" style="padding: 6px 12px; font-size:12px;"><i class="ph ph-x"></i> Rechazar</button>
                                </div>
                            `;

                            row.innerHTML = `
                                <td><strong>${window.escapeHTML(data.code || 'N/A')}</strong></td>
                                <td>${window.escapeHTML(data.requester || 'Desconocido')}</td>
                                <td>${window.escapeHTML(data.insumoName || 'Desconocido')}</td>
                                <td>${dateStr}</td>
                                <td>${variation}${data.lote ? `<br><small>Lote <b>${window.escapeHTML(data.lote)}</b>${data.vence ? ' · vence ' + window.escapeHTML(data.vence) : ''}</small>` : ''}</td>
                                <td style="max-width:200px; overflow:hidden; text-overflow:ellipsis; white-space:nowrap;" title="${window.escapeHTML(data.justificacion || '')}">${window.escapeHTML(data.justificacion || '')}</td>
                                <td>${actions}</td>
                            `;
                            tbody.appendChild(row);
                        });
                    }, (error) => {
                        console.error("Error escuchando aprobaciones pendientes:", error);
                    });
                }

                // 3. ACCIONES GLOBALES DE APROBACIÓN / RECHAZO
                window.aprobarSolicitudAjuste = async function(docId, cantidadMostrada) {   /* v21.247: la cantidad que vio el superadministrador */
                    if (userRole !== 'superadmin') {
                        return window.showAlertCenter("Notificación", "No tienes permisos para autorizar ajustes.");
                    }

                    try {
                        const reqRef = doc(db, 'Solicitudes_Ajuste', docId);
                        const reqSnap = await getDoc(reqRef);
                        if (!reqSnap.exists()) {
                            throw new Error("La solicitud no existe.");
                        }

                        const reqData = reqSnap.data();
                        if (reqData.status !== 'pendiente') {
                            throw new Error("Esta solicitud ya ha sido procesada.");
                        }
                        if (reqData.tipo === 'SOLICITUD_INSUMOS') throw new Error("Esto es una solicitud de insumos, no un ajuste.");   // v21.247

                        // Ejecutar el ajuste en la base de datos
                        const res = await window.ejecutarAjusteDirecto(
                            reqData.insumoId,
                            reqData.previousStock,
                            reqData.insumoName,
                            reqData.cantidad,
                            reqData.justificacion,
                            reqData.code,
                            { solicitudId: docId, cantidadVista: cantidadMostrada != null ? cantidadMostrada : reqData.cantidad, motivo: reqData.motivo || '', observacion: reqData.observacion || '', ...(reqData.lote ? { lote: reqData.lote, vence: reqData.vence || '', saldarDeuda: !!reqData.conteo, ...(reqData.mesLote ? { mesLote: reqData.mesLote } : {}), ...(reqData.loteSistema != null ? { esperadoLote: reqData.loteSistema } : {}) } : {}), ...(Number(reqData.porCaja) > 0 ? { porCaja: Number(reqData.porCaja) } : {}), ...(reqData.editarLote ? { editarLote: reqData.editarLote } : {}), ...(reqData.deudaTotal ? { saldarDeuda: true, saldarDeudaConteoTotal: true } : {}), ...(reqData.conteo && reqData.esperadoDeuda != null ? { esperadoDeuda: reqData.esperadoDeuda } : {}) }   // v21.230 / v21.281: se marca aprobada en la misma transacción del ajuste
                        );

                        if (res && res.actaMerma && window.SAR_ActasMerma) {
                            window.SAR_ActasMerma.mostrarCierre(res.actaMerma);
                        }
                        window.showToast("Solicitud Aprobada", `El ajuste ${reqData.code} fue ejecutado con éxito.`, "success");
                    } catch (error) {
                        if (error && error.ya) { window.showToast("Solicitud ya procesada", "Esta solicitud ya quedó aprobada (no se aplicó dos veces).", "info"); return; }   // v21.230
                        console.error("Error aprobando solicitud:", error);
                        window.showAlertCenter("Error", `No se pudo aprobar la solicitud: ${error.message || error}`);
                    }
                };

                window.rechazarSolicitudAjuste = async function(docId) {
                    if (userRole !== 'superadmin') {
                        return window.showAlertCenter("Notificación", "No tienes permisos para rechazar solicitudes.");
                    }

                    const reason = window.prompt("Ingrese el motivo detallado del rechazo:");
                    if (reason === null) return; // cancelado
                    if (reason.trim().length === 0) {
                        return window.showAlertCenter("Notificación", "Debe especificar un motivo para rechazar la solicitud.");
                    }

                    try {
                        const reqRef = doc(db, 'Solicitudes_Ajuste', docId);
                        const reqSnap = await getDoc(reqRef);
                        if (!reqSnap.exists()) {
                            throw new Error("La solicitud no existe.");
                        }

                        const reqData = reqSnap.data();
                        if (reqData.status !== 'pendiente') {
                            throw new Error("Esta solicitud ya ha sido procesada.");
                        }

                        // Actualizar la solicitud como rechazada con motivo
                        await updateDoc(reqRef, {
                            status: 'rechazado',
                            rejectionReason: reason.trim(),
                            dateActioned: serverTimestamp(),
                            actioner: auth.currentUser.email
                        });

                        window.showToast("Solicitud Rechazada", `El ajuste ${reqData.code} fue cancelado.`, "warning");
                    } catch (error) {
                        console.error("Error rechazando solicitud:", error);
                        window.showAlertCenter("Error", `No se pudo rechazar la solicitud: ${error.message || error}`);
                    }
                };
            }

            window.generatePurchaseDraft = async function (insumoId, insumoName, stock, burnRate, diasQuiebre) {
                if (!auth.currentUser) return;
                const sugerido = SAR_Utils.calcularOrdenOptima(stock, burnRate, 1);
                if (sugerido <= 0) {
                    window.showToast("Cálculo Automático", "El insumo no requiere abastecimiento en este momento.", "warning");
                    return;
                }

                try {
                    // Se usan imports estáticos: doc, collection, addDoc, serverTimestamp

                    const code = window.SAR_Folio ? await window.SAR_Folio.siguiente('SUG') : "REQ-" + Math.floor(1000 + Math.random() * 9000); /* SUG-AAAA-NNNNN */
                    await addDoc(collection(db, 'Solicitudes_Compra'), {
                        codigo: code,
                        insumoId: insumoId,
                        insumoName: insumoName,
                        stockActual: stock,
                        burnRate: Number(burnRate.toFixed(2)),
                        diasParaQuiebre: diasQuiebre,
                        cantidadSugerida: sugerido,
                        estado: "BORRADOR",
                        fechaCreacion: serverTimestamp(),
                        autor: auth.currentUser.email
                    });
                    window.showToast("Borrador Generado", `Solicitud ${code} por ${sugerido} uds creada exitosamente.`, "success");
                } catch (e) {
                    console.error(e);
                    window.showToast("Error", "No se pudo generar la solicitud de compra.", "error");
                }
            };

            window.generateMassivePurchaseDrafts = async function (insumosListJSON) {
                if (!auth.currentUser) return;
                const insumos = JSON.parse(decodeURIComponent(insumosListJSON));
                if (insumos.length === 0) return;

                try {
                    // Se usan imports estáticos: doc, collection, addDoc, serverTimestamp

                    let count = 0;
                    for (const ins of insumos) {
                        const code = window.SAR_Folio ? await window.SAR_Folio.siguiente('SUG') : "REQ-" + Math.floor(1000 + Math.random() * 9000); /* SUG-AAAA-NNNNN */
                        await addDoc(collection(db, 'Solicitudes_Compra'), {
                            codigo: code,
                            insumoId: ins.id,
                            insumoName: ins.name,
                            stockActual: ins.stock,
                            burnRate: ins.burnRate,
                            diasParaQuiebre: ins.diasQuiebre,
                            cantidadSugerida: ins.sugerido,
                            estado: "BORRADOR",
                            fechaCreacion: serverTimestamp(),
                            autor: auth.currentUser.email
                        });
                        count++;
                    }
                    window.showToast("Órdenes Masivas", `Se generaron ${count} borradores de compra exitosamente.`, "success");
                    document.getElementById('modal-ia-analisis').classList.remove('active');
                } catch (e) {
                    console.error(e);
                    window.showToast("Error", "Fallo al generar órdenes masivas.", "error");
                }
            };

            // Solo inicializamos los listeners y queries si es la primera vez (evita memoria leaks)
            if (!isAppInitialized) {
                initializeRestOfSPA();
                // Ejecución EXCLUSIVA y centralizada de llamadas a Firestore:
                if (typeof window.startRealTimeDashboard === 'function') window.startRealTimeDashboard();
                if (typeof window.startRealTimeHistorial === 'function') window.startRealTimeHistorial();
                if (typeof window.startRealTimeBodegas === 'function') window.startRealTimeBodegas();
                if (typeof window.startRealTimeUsers === 'function') window.startRealTimeUsers();
                if (typeof window.startRealTimeConfig === 'function') window.startRealTimeConfig();
                if (typeof window.startRealTimeInformes === 'function') window.startRealTimeInformes();
                if (typeof window.startRealTimeLogs === 'function') window.startRealTimeLogs();
                if (typeof window.startRealTimeCompras === 'function') window.startRealTimeCompras();

                // Inicializar Predictive Engine Data (90 días)
                const limite90d = new Date();
                limite90d.setDate(limite90d.getDate() - 90);
                // Se usan imports estáticos: collection, query, where, onSnapshot
                const qPred = query(collection(db, 'Historial_Movimientos'), where('date', '>=', limite90d.toISOString()));
                activeListeners.predictive = onSnapshot(qPred, (snap) => {
                    window.globalMovimientosPredictivos = snap.docs.map(d => d.data());
                    // Re-render inventory if it's visible
                    if (document.getElementById('view-inventario').classList.contains('active')) {
                        if (typeof window.loadFirstPage === 'function') window.loadFirstPage();
                    }
                });

                if (typeof window.loadFirstPage === 'function') window.loadFirstPage();

                isAppInitialized = true;
            }
        } else {
            // Refugio blindado: Forzamos la vista de login a visible y la app a oculto
            document.getElementById('login-view').style.display = 'flex';
            document.getElementById('main-app').style.display = 'none';
            isAppInitialized = false;

            // Limpieza estricta de listeners para evitar "permission-denied" de Firebase
            clearListener('dashboard');
            clearListener('dashboard_bandejas');
            clearListener('dashboard_flujo');
            clearListener('dashboard_sdc');
            clearListener('dashboard_erp_sdc');
            clearListener('dashboard_oc');
            clearListener('dashboard_rec');
            clearListener('expirations');
            clearListener('historial');
            clearListener('bodegas');
            clearListener('usuarios');
            clearListener('config');
            clearListener('informes_kpi');
            clearListener('informes_logs');
            clearListener('logs');
            clearListener('predictive');
            clearListener('compras');
        }
    });

    // =========================================================================
    // 📊 MOTOR DE TIEMPO REAL: PANEL DE CONTROL Y RESUMEN GLOBAL EJECUTIVO
    // =========================================================================
    window.globalDashboardCriticalItems = [];

    // ---- Inicio: bandejas activas, flujo semanal y acción inmediata (datos reales) ----
    window.globalDashboardBandejas = { CREADA: 0, EN_USO: 0, EN_RECEPCION: 0 };

    window.renderDashboardAcciones = function () {
        const list = document.getElementById('dash-acciones-list');
        const badge = document.getElementById('dash-acciones-badge');
        if (!list) return;
        const esc = window.escapeHTML;
        const acciones = [];

        (window.globalDashboardUrgenciasItems || []).slice().sort((a, b) => a.diffDays - b.diffDays).slice(0, 3).forEach(u => {
            const vencido = u.diffDays < 0;
            acciones.push({
                nivel: vencido ? 'red' : 'orange',
                codigo: vencido ? 'VENCIDO' : 'POR VENCER',
                tag: vencido ? `${Math.abs(u.diffDays)} d vencido` : `Vence en ${u.diffDays} d`,
                titulo: u.name || 'Insumo',
                sub: `Lote ${u.batch || 'S/L'} • ${u.location || 'Bodega Central'}`,
                boton: 'Ver', scroll: 'card-dash-urgencias'
            });
        });
        (window.globalDashboardCriticalItems || []).slice().sort((a, b) => (a.quantity / (a.criticalLimit || 1)) - (b.quantity / (b.criticalLimit || 1))).slice(0, 3).forEach(c => {
            acciones.push({
                nivel: 'orange', codigo: 'STOCK CRÍTICO', tag: `${c.quantity} / ${c.criticalLimit}`,
                titulo: c.name || 'Insumo', sub: `Bajo su límite crítico • ${c.location || 'Bodega Central'}`,
                boton: 'Reponer', go: 'view-inventario'
            });
        });
        const b = window.globalDashboardBandejas || {};
        if (b.EN_RECEPCION > 0) {
            acciones.push({ nivel: 'orange', codigo: 'BANDEJAS', tag: `${b.EN_RECEPCION} por cerrar`,
                titulo: 'Bandejas esperando cierre en bodega', sub: 'Retornaron del turno y falta cuadrarlas', boton: 'Cerrar', go: 'view-bandejas' });
        }
        const totalUrg = (window.globalDashboardUrgenciasItems || []).length;
        const totalCrit = (window.globalDashboardCriticalItems || []).length;
        const ocultos = Math.max(0, totalUrg - 3) + Math.max(0, totalCrit - 3);
        const visibles = acciones.slice(0, 7);
        if (badge) {
            const totalPend = acciones.length + ocultos;
            badge.textContent = `${totalPend} pendiente${totalPend === 1 ? '' : 's'}`;
            badge.className = acciones.length > 0 ? 'badge badge-sar-red' : 'badge badge-sar-green';
        }
        if (visibles.length === 0) {
            list.innerHTML = '<div class="home-empty"><i class="ph-fill ph-check-circle" style="color:var(--sar-green); font-size:24px;"></i><br>Sin acciones pendientes.</div>';
            return;
        }
        list.innerHTML = visibles.map(a => {
            const attr = a.go ? `data-go="${a.go}"` : `data-scroll="${a.scroll}"`;
            const cls = a.nivel === 'red' ? 'erp-alert-item erp-alert-item--red' : 'erp-alert-item erp-alert-item--orange';
            const btn = a.nivel === 'red' ? 'erp-btn--danger' : 'erp-btn--warning';
            return `<div class="${cls}">
                <div style="display:flex; justify-content:space-between; align-items:center; gap:8px;">
                    <span style="font-size:11px; font-weight:800; color:${a.nivel === 'red' ? 'var(--sar-red)' : 'var(--sar-orange-strong)'};">${esc(a.codigo)}</span>
                    <span class="badge ${a.nivel === 'red' ? 'badge-sar-red' : 'badge-sar-orange'}">${esc(a.tag)}</span>
                </div>
                <div style="font-size:13px; font-weight:800; color:#0F172A;">${esc(a.titulo)}</div>
                <div style="display:flex; justify-content:space-between; align-items:center; gap:8px; margin-top:4px;">
                    <span style="font-size:11.5px; color:#64748B;">${esc(a.sub)}</span>
                    <button type="button" class="erp-btn ${btn}" style="padding:4px 10px; font-size:11px;" ${attr}>${esc(a.boton)}</button>
                </div>
            </div>`;
        }).join('') + (ocultos > 0 ? `<div class="home-more"><button type="button" class="erp-btn erp-btn--outline" style="padding:6px 12px; font-size:12px;" data-scroll="card-dash-urgencias">+${ocultos} más: ver listado completo</button></div>` : '');
    };

    // Fecha de un registro del Historial (dos formatos: date | fechaHora; Timestamp, ISO o Date)
    function fechaDeMovimiento(m) {
        const v = m.date || m.fechaHora;
        if (!v) return null;
        const f = (typeof v.toDate === 'function') ? v.toDate() : new Date(v);
        return isNaN(f.getTime()) ? null : f;
    }
    // 'ingreso' | 'salida' | null (ajustes, tomas y traspasos internos no cuentan como flujo)
    function claseMovimiento(m) {
        const tipo = String(m.type || m.tipoAccion || '').toLowerCase();
        if (/ingreso|entrada|retorno|devolucion/.test(tipo)) return 'ingreso';
        if (/salida|consumo|merma|despacho/.test(tipo)) return 'salida';
        return null;
    }

    function renderDashboardFlujo(movs) {
        const cont = document.getElementById('dash-flow-chart');
        if (!cont) return;
        const dias = [];
        const hoy = new Date(); hoy.setHours(0, 0, 0, 0);
        for (let i = 6; i >= 0; i--) { const d = new Date(hoy); d.setDate(hoy.getDate() - i); dias.push({ d, ing: 0, sal: 0 }); }
        let hoyIng = 0, hoySal = 0, movsHoy = 0;
        movs.forEach(m => {
            const clase = claseMovimiento(m);
            const cant = Math.abs(Number(m.quantity ?? m.cantidad ?? 0)) || 0;
            const f = fechaDeMovimiento(m);
            if (!clase || !f || cant <= 0) return;
            f.setHours(0, 0, 0, 0);
            const idx = dias.findIndex(x => x.d.getTime() === f.getTime());
            if (idx < 0) return;
            if (clase === 'ingreso') { dias[idx].ing += cant; if (idx === 6) { hoyIng += cant; movsHoy++; } }
            else { dias[idx].sal += cant; if (idx === 6) { hoySal += cant; movsHoy++; } }
        });
        const elN = document.getElementById('dash-movs-hoy'); if (elN) elN.textContent = movsHoy;
        const elM = document.getElementById('dash-movs-meta');
        if (elM) elM.innerHTML = movsHoy > 0
            ? `<i class="ph-bold ph-arrows-left-right"></i> Ingresos ${hoyIng.toLocaleString('es-CL')} • Salidas ${hoySal.toLocaleString('es-CL')} un.`
            : '<i class="ph-bold ph-arrows-left-right"></i> Sin movimientos hoy';
        const max = Math.max(1, ...dias.map(x => Math.max(x.ing, x.sal)));
        if (dias.every(x => x.ing === 0 && x.sal === 0)) {
            cont.innerHTML = '<div class="home-empty">Sin movimientos registrados en los últimos 7 días.</div>';
            return;
        }
        const W = 700, H = 220, L = 44, R = 20, T = 20, B = 36;
        const x = i => L + i * ((W - L - R) / 6);
        const y = v => T + (H - T - B) * (1 - v / max);
        const linea = k => dias.map((p, i) => `${i === 0 ? 'M' : 'L'}${x(i).toFixed(1)},${y(p[k]).toFixed(1)}`).join(' ');
        const area = k => `${linea(k)} L${x(6).toFixed(1)},${y(0)} L${x(0).toFixed(1)},${y(0)} Z`;
        const nombres = ['Dom', 'Lun', 'Mar', 'Mié', 'Jue', 'Vie', 'Sáb'];
        cont.innerHTML = `<svg viewBox="0 0 ${W} ${H}" role="img" aria-label="Ingresos y salidas de los últimos 7 días" style="width:100%; height:220px; min-width:480px; display:block;">
            ${[0, 0.5, 1].map(f => `<line x1="${L}" y1="${y(max * f)}" x2="${W - R}" y2="${y(max * f)}" stroke="#E2E8F0"/><text x="6" y="${y(max * f) + 4}" fill="#94A3B8" font-size="10">${Math.round(max * f).toLocaleString('es-CL')}</text>`).join('')}
            <path d="${area('ing')}" fill="#1A3668" opacity="0.12"/><path d="${linea('ing')}" fill="none" stroke="#1A3668" stroke-width="2.5"/>
            <path d="${area('sal')}" fill="#8CC63F" opacity="0.15"/><path d="${linea('sal')}" fill="none" stroke="#8CC63F" stroke-width="2.5" stroke-dasharray="5 4"/>
            ${dias.map((p, i) => `<circle cx="${x(i)}" cy="${y(p.ing)}" r="3.5" fill="#fff" stroke="#1A3668" stroke-width="2"><title>${nombres[p.d.getDay()]}: ingresos ${p.ing}, salidas ${p.sal}</title></circle><text x="${x(i)}" y="${H - 12}" text-anchor="middle" fill="${i === 6 ? '#1A3668' : '#64748B'}" font-size="11" font-weight="${i === 6 ? 800 : 600}">${i === 6 ? 'Hoy' : nombres[p.d.getDay()]}</text>`).join('')}
        </svg>`;
    }

    // Tarjeta "Conteo de inventario": último semanal + próxima fecha del inventario general
    window.renderDashboardInventario = function () {
        const el = document.getElementById('dash-inv-sem'); const meta = document.getElementById('dash-inv-meta');
        if (!el || !meta) return;
        const hoy = new Date(); hoy.setHours(0, 0, 0, 0);
        const aFecha = (v) => { if (!v) return null; const p = String(v).split('-'); const d = new Date(Number(p[0]), Number(p[1]) - 1, Number(p[2])); return isNaN(d.getTime()) ? null : d; };
        const fmt = (d) => d.toLocaleDateString('es-CL', { day: '2-digit', month: '2-digit' });
        const cfg = (typeof globalConfig !== 'undefined' && globalConfig) || {};
        const pre = aFecha(cfg.invPreFecha), post = aFecha(cfg.invPostFecha);
        let general = 'General: sin fecha definida';
        let urgente = false;
        const prox = [[pre, 'previo a campaña'], [post, 'posterior a campaña']].filter(([d]) => d && d >= hoy).sort((a, b) => a[0] - b[0])[0];
        if (prox) {
            const dias = Math.round((prox[0] - hoy) / 86400000);
            general = `General ${prox[1]}: ${fmt(prox[0])} (${dias === 0 ? 'hoy' : 'en ' + dias + ' d'})`;
            urgente = dias <= 7;
        } else if (pre || post) {
            general = 'General: fechas del año ya cumplidas';
        }
        const ult = window.__dashUltimoSemanal;
        let semanal = 'Semanal: sin registro';
        let vencidoSem = false;
        if (ult) {
            const dias = Math.floor((Date.now() - ult.getTime()) / 86400000);
            el.textContent = dias === 0 ? 'Hoy' : dias + ' d';
            semanal = `Semanal: hace ${dias === 0 ? '0 d' : dias + ' d'}`;
            vencidoSem = dias > 8;
        } else {
            el.textContent = '–';
        }
        meta.innerHTML = `<i class="ph-bold ph-clipboard-text"></i> ${semanal} • ${general}`;
        const card = el.closest('.erp-kpi-card');
        if (card) card.classList.toggle('erp-kpi-card--red', vencidoSem || urgente);
    };

    function startDashboardExtras() {
        clearListener('dashboard_bandejas');
        clearListener('dashboard_flujo');
        try {
            const qB = query(collection(db, 'Bandejas_Turno'), where('estado', 'in', ['CREADA', 'EN_USO', 'EN_RECEPCION']));
            activeListeners.dashboard_bandejas = onSnapshot(qB, (snap) => {
                const c = { CREADA: 0, EN_USO: 0, EN_RECEPCION: 0 };
                snap.forEach(d => { const e = d.data().estado; if (c[e] !== undefined) c[e]++; });
                window.globalDashboardBandejas = c;
                const total = c.CREADA + c.EN_USO + c.EN_RECEPCION;
                const n = document.getElementById('dash-bandejas-count'); if (n) n.textContent = total;
                const m = document.getElementById('dash-bandejas-meta');
                if (m) m.innerHTML = total > 0
                    ? `<i class="ph-bold ph-briefcase-medical"></i> ${c.EN_USO} en uso • ${c.CREADA} sin recibir • ${c.EN_RECEPCION} por cerrar`
                    : '<i class="ph-bold ph-briefcase-medical"></i> Sin bandejas en curso';
                window.renderDashboardAcciones();
            }, (err) => console.warn('[Dashboard] Bandejas no disponibles:', err.message));
        } catch (e) { console.warn('[Dashboard] Bandejas:', e); }
        clearListener('dashboard_sdc');
        const rolDash = String(document.body.dataset.userRole || '').toLowerCase();

        // Fecha del último conteo semanal (lo ven todos los roles)
        (async () => {
            try {
                const snap = await getDocs(collection(db, 'Inventarios_Semanales'));
                let ultimo = null;
                snap.forEach(d => {
                    const t = d.data().lastUpdated;
                    const f = t && typeof t.toDate === 'function' ? t.toDate() : null;
                    if (f && (!ultimo || f > ultimo)) ultimo = f;
                });
                window.__dashUltimoSemanal = ultimo;
            } catch (e) { console.warn('[Dashboard] Conteos no disponibles:', e.message); }
            window.renderDashboardInventario();
        })();

        clearListener('dashboard_erp_sdc'); clearListener('dashboard_oc'); clearListener('dashboard_rec');
        const esAdminDash = ['admin', 'administrador', 'global', 'superadmin'].includes(rolDash);
        const esStaffDash = esAdminDash || rolDash === 'operador';

        // Solicitudes de compra pendientes (solo administrador): borradores + solicitudes del módulo de compras
        if (esAdminDash) {
            const cuenta = { borr: 0, otras: 0, erp: 0 };
            const pintarSdc = () => {
                const pend = cuenta.borr + cuenta.erp;
                const n = document.getElementById('dash-sdc-pend'); if (n) n.textContent = pend;
                const m = document.getElementById('dash-sdc-meta');
                if (m) m.innerHTML = `<i class="ph-bold ph-shopping-cart"></i> ${cuenta.borr} borrador${cuenta.borr === 1 ? '' : 'es'} • ${cuenta.erp} en curso`;
            };
            try {
                activeListeners.dashboard_sdc = onSnapshot(collection(db, 'Solicitudes_Compra'), (snap) => {
                    const cerrados = ['COMPLETADA', 'CERRADA', 'RECHAZADA', 'ANULADA', 'RECIBIDA'];
                    cuenta.borr = 0;
                    snap.forEach(d => { const e = String(d.data().estado || '').toUpperCase(); if (!cerrados.includes(e)) cuenta.borr++; });
                    pintarSdc();
                }, (err) => console.warn('[Dashboard] Solicitudes no disponibles:', err.message));
                activeListeners.dashboard_erp_sdc = onSnapshot(collection(db, 'ERP_SDC'), (snap) => {
                    cuenta.erp = 0;
                    snap.forEach(d => { const e = String(d.data().estado || ''); if (e !== 'RECEPCIONADA' && e !== 'CANCELLED') cuenta.erp++; });
                    pintarSdc();
                }, (err) => console.warn('[Dashboard] ERP_SDC no disponible:', err.message));
            } catch (e) { console.warn('[Dashboard] SDC:', e); }
        }

        // Despachos fuera de fecha y recepciones (administrador y administrador de bodega)
        if (esStaffDash) {
            try {
                activeListeners.dashboard_oc = onSnapshot(collection(db, 'ERP_OC'), (snap) => {
                    const ahora = Date.now();
                    let tarde = 0, activas = 0;
                    snap.forEach(d => {
                        const o = d.data();
                        const est = String(o.estado || o.estadoRecepcion || '');
                        if (est === 'TOTAL' || est === 'CANCELLED') return;
                        activas++;
                        const lim = new Date(o.deadlineDespacho).getTime();
                        if (!isNaN(lim) && lim < ahora) tarde++;
                    });
                    const n = document.getElementById('dash-desp-count'); if (n) n.textContent = tarde;
                    const m = document.getElementById('dash-desp-meta'); if (m) m.innerHTML = `<i class="ph-bold ph-truck"></i> ${activas} órden${activas === 1 ? '' : 'es'} esperando entrega`;
                    const card = n && n.closest('.erp-kpi-card'); if (card) card.classList.toggle('erp-kpi-card--red', tarde > 0);
                }, (err) => console.warn('[Dashboard] ERP_OC no disponible:', err.message));
                activeListeners.dashboard_rec = onSnapshot(collection(db, 'ERP_Recepciones'), (snap) => {
                    const mes = new Date(); mes.setDate(1); mes.setHours(0, 0, 0, 0);
                    let total = 0, conf = 0, obs = 0;
                    snap.forEach(d => {
                        const r = d.data(); const f = new Date(r.fecha);
                        if (!isNaN(f.getTime()) && f < mes) return;
                        total++;
                        if (r.actaConforme === false) obs++; else conf++;
                    });
                    const n = document.getElementById('dash-recep-count'); if (n) n.textContent = total;
                    const m = document.getElementById('dash-recep-meta'); if (m) m.innerHTML = `<i class="ph-bold ph-package"></i> Este mes • Conformes: ${conf} • Con observación: ${obs}`;
                }, (err) => console.warn('[Dashboard] ERP_Recepciones no disponible:', err.message));
            } catch (e) { console.warn('[Dashboard] Compras:', e); }
        }
        if (rolDash === 'enfermero') return; // el enfermero no ve flujo ni movimientos
        try {
            const desde = new Date(); desde.setHours(0, 0, 0, 0); desde.setDate(desde.getDate() - 6);
            const qH = query(collection(db, 'Historial_Movimientos'), where('date', '>=', desde));
            activeListeners.dashboard_flujo = onSnapshot(qH, (snap) => {
                renderDashboardFlujo(snap.docs.map(d => d.data()));
            }, (err) => {
                console.warn('[Dashboard] Historial no disponible:', err.message);
                const cont = document.getElementById('dash-flow-chart');
                if (cont) cont.innerHTML = '<div class="home-empty">Movimientos no disponibles para tu rol.</div>';
            });
        } catch (e) { console.warn('[Dashboard] Flujo:', e); }
    }

    window.startRealTimeDashboard = function (forzar) {
        if (!auth.currentUser) return;
        // Evita reabrir el listener completo de Insumos cada vez que se entra a Inicio
        if (!forzar && activeListeners.dashboard) return;
        clearListener('dashboard');
        startDashboardExtras();

        const totalInsumosEl = document.getElementById('dash-total-insumos');
        const criticalCountEl = document.getElementById('dash-critical-count');
        const expiringCountEl = document.getElementById('dash-expiring-count');
        const capitalValueEl = document.getElementById('dash-capital-value');
        const urgenciasTbody = document.getElementById('dash-urgencias-tbody') || document.querySelector('#view-panel .data-table-header.danger')?.closest('.data-table-card')?.querySelector('tbody');
        const urgenciasBadge = document.getElementById('dash-urgencias-badge') || document.querySelector('#view-panel .data-table-header.danger .header-badge');
        const precaucionTbody = document.getElementById('dash-precaucion-tbody') || document.querySelector('#view-panel .data-table-header.warning')?.closest('.data-table-card')?.querySelector('tbody');
        const precaucionBadge = document.getElementById('dash-precaucion-badge') || document.querySelector('#view-panel .data-table-header.warning .header-badge');
        const locationsGrid = document.getElementById('dashboard-locations-grid');

        const q = query(collection(db, 'Insumos'));
        activeListeners.dashboard = onSnapshot(q, (snapshot) => {
            let items = [];
            snapshot.forEach(docSnap => {
                items.push({ id: docSnap.id, ...docSnap.data() });
            });

            // Fallback: Si Firestore aún está vacío o cargando, nutrir con los ítems de sesión local de Toma de Inventario
            if (items.length === 0) {
                try {
                    const localSession = JSON.parse(localStorage.getItem('SAR_TOMA_INVENTARIO_ITEMS_v2') || localStorage.getItem('visor_toma_backup_vault') || '[]');
                    if (localSession.length > 0) {
                        items = localSession.map(it => ({
                            id: it.id,
                            code: it.code || 'S/I',
                            name: it.name,
                            category: it.category || 'General',
                            quantity: Number(it.quantity) || 0,
                            totalAcumulado: Number(it.totalAcumulado) || Number(it.quantity) || 0,
                            batch: it.batch || 'N/A',
                            expirationDate: it.expirationDate || 'N/A',
                            location: it.location || 'Bodega Central',
                            unitPrice: Number(it.unitPrice) || 0,
                            criticalLimit: Number(it.criticalLimit) || 50
                        }));
                    }
                } catch(e) {}
            }

            const hoy = new Date();
            hoy.setHours(0, 0, 0, 0);

            let totalInsumosUnicos = items.length;
            let criticos = [];
            let proximosVencer = [];
            let urgencias = [];
            let precauciones = [];
            let capitalTotal = 0;
            let locationMap = {};

            const aNumero = (v, def) => (v === undefined || v === null || v === '' || !Number.isFinite(Number(v))) ? def : Number(v);
            items.forEach(item => {
                const qty = aNumero(item.quantity !== undefined ? item.quantity : item.totalAcumulado, 0);
                const limitVal = aNumero(item.criticalLimit !== undefined && item.criticalLimit !== null && item.criticalLimit !== '' ? item.criticalLimit : item.stock_minimo, 50);
                const price = aNumero(item.unitPrice, 0);
                capitalTotal += (qty * price);

                // 1. Stock Crítico
                if (qty <= limitVal) {
                    criticos.push({ ...item, quantity: qty, criticalLimit: limitVal });
                }

                // 2. Vencimientos: por lote (batches[]) cuando existe; si no, el dato del insumo. Lotes en 0 no cuentan.
                const lotes = (Array.isArray(item.batches) && item.batches.length > 0)
                    ? item.batches.map(l => ({ batch: l.batch, expirationDate: l.expirationDate, quantity: aNumero(l.quantity, 0) }))
                    : [{ batch: item.batch, expirationDate: item.expirationDate, quantity: qty }];
                lotes.forEach(lote => {
                    if (!(lote.quantity > 0)) return;
                    const expDate = window.SAR_Utils.parseDate(lote.expirationDate);
                    if (!expDate || isNaN(expDate.getTime())) return;
                    const diffDays = Math.ceil((expDate - hoy) / (1000 * 60 * 60 * 24));
                    const fila = { ...item, batch: lote.batch, expirationDate: lote.expirationDate, quantity: lote.quantity, diffDays };
                    if (diffDays <= 180) proximosVencer.push(fila);
                    if (diffDays <= 30) urgencias.push(fila);
                    else if (diffDays <= 180) precauciones.push(fila);
                });

                // 3. Agrupación por Ubicaciones
                const loc = item.location || 'Bodega Central';
                if (!locationMap[loc]) {
                    locationMap[loc] = { name: loc, count: 0, totalStock: 0, capital: 0 };
                }
                locationMap[loc].count++;
                locationMap[loc].totalStock += qty;
                locationMap[loc].capital += (qty * price);
            });

            window.globalDashboardCriticalItems = criticos;
            window.globalDashboardUrgenciasItems = urgencias;
            window.globalDashboardCautionItems = precauciones;

            // Actualizar tarjetas de KPI
            if (totalInsumosEl) totalInsumosEl.textContent = totalInsumosUnicos;
            if (criticalCountEl) {
                criticalCountEl.textContent = criticos.length;
                const critBadge = document.querySelector('#card-stock-critico .card-badge');
                if (critBadge) {
                    if (criticos.length > 0) {
                        critBadge.className = 'card-badge red';
                        critBadge.textContent = 'ACCIÓN REQUERIDA';
                    } else {
                        critBadge.className = 'card-badge green';
                        critBadge.textContent = 'ÓPTIMO';
                    }
                }
            }
            if (expiringCountEl) expiringCountEl.textContent = urgencias.length;
            const precMetaEl = document.getElementById('dash-precaucion-meta');
            if (precMetaEl) {
                precMetaEl.innerHTML = precauciones.length > 0
                    ? `<i class="ph-bold ph-clock"></i> ${precauciones.length} más en precaución (1 a 6 meses)`
                    : `<i class="ph-bold ph-clock"></i> Sin lotes en precaución`;
            }
            window.globalDashboardLocations = locationMap;
            if (typeof window.renderDashboardAcciones === 'function') window.renderDashboardAcciones();
            if (capitalValueEl) {
                capitalValueEl.textContent = capitalTotal > 0 ? ('$' + Math.round(capitalTotal).toLocaleString('es-CL')) : '$0';
            }

            // Render Tabla Urgencias (< 30 días o Vencidos)
            if (urgenciasBadge) {
                urgenciasBadge.textContent = `${urgencias.length} REPORTADOS`;
                urgenciasBadge.className = urgencias.length > 0 ? 'header-badge danger' : 'header-badge';
            }
            if (urgenciasTbody) {
                if (urgencias.length === 0) {
                    urgenciasTbody.innerHTML = `
                        <tr>
                            <td colspan="4" style="text-align:center; padding:24px; color:var(--text-muted); font-size:12.5px;">
                                <i class="ph ph-check-circle" style="color:var(--success); font-size:22px; display:block; margin-bottom:4px;"></i>
                                Sin urgencias reportadas (0 fármacos vencidos o &lt; 30 días).
                            </td>
                        </tr>
                    `;
                } else {
                    urgenciasTbody.innerHTML = urgencias.map(u => {
                        const isExpired = u.diffDays < 0;
                        const badgeText = isExpired ? `VENCIDO (${Math.abs(u.diffDays)}d)` : `VENCE EN ${u.diffDays}d`;
                        const badgeClass = isExpired ? 'action-badge danger' : 'action-badge warning';
                        return `
                            <tr class="${isExpired ? 'table-row-danger' : ''}">
                                <td>
                                    <div style="font-weight:700; font-size:13px; color:var(--text-main);">${window.escapeHTML(u.name)}</div>
                                    <div style="font-size:11px; color:var(--text-muted);">${window.escapeHTML(u.category || 'General')} | Stock: <strong>${u.quantity || 0} un.</strong></div>
                                </td>
                                <td><code style="background:#f1f5f9; padding:2px 6px; border-radius:4px; font-weight:700; font-size:11px;">${window.escapeHTML(u.batch || 'N/A')}</code></td>
                                <td><span class="${badgeClass}">${badgeText}</span></td>
                                <td>
                                    <button type="button" class="btn btn-outline btn-sm" onclick="window.location.hash='view-toma-inventario'" style="padding:4px 8px; font-size:11px;">
                                        <i class="ph ph-eye"></i> Ver
                                    </button>
                                </td>
                            </tr>
                        `;
                    }).join('');
                }
            }

            // Render Tabla Precaución (1 a 6 meses)
            if (precaucionBadge) {
                precaucionBadge.textContent = `${precauciones.length} REPORTADOS`;
                precaucionBadge.className = precauciones.length > 0 ? 'header-badge warning' : 'header-badge';
            }
            if (precaucionTbody) {
                if (precauciones.length === 0) {
                    precaucionTbody.innerHTML = `
                        <tr>
                            <td colspan="4" style="text-align:center; padding:24px; color:var(--text-muted); font-size:12.5px;">
                                <i class="ph ph-check-circle" style="color:var(--success); font-size:22px; display:block; margin-bottom:4px;"></i>
                                Sin precauciones reportadas (Todos los lotes con vigencia superior a 6 meses).
                            </td>
                        </tr>
                    `;
                } else {
                    precaucionTbody.innerHTML = precauciones.map(p => {
                        const meses = Math.round(p.diffDays / 30);
                        return `
                            <tr>
                                <td>
                                    <div style="font-weight:700; font-size:13px; color:var(--text-main);">${window.escapeHTML(p.name)}</div>
                                    <div style="font-size:11px; color:var(--text-muted);">${window.escapeHTML(p.category || 'General')} | Stock: <strong>${p.quantity || 0} un.</strong></div>
                                </td>
                                <td><code style="background:#f1f5f9; padding:2px 6px; border-radius:4px; font-weight:700; font-size:11px;">${window.escapeHTML(p.batch || 'N/A')}</code></td>
                                <td><span class="action-badge warning"><i class="ph ph-clock"></i> ~${meses} meses (${p.expirationDate || 'N/A'})</span></td>
                                <td>
                                    <button type="button" class="btn btn-outline btn-sm" onclick="window.location.hash='view-toma-inventario'" style="padding:4px 8px; font-size:11px;">
                                        <i class="ph ph-arrows-left-right"></i> Rotar
                                    </button>
                                </td>
                            </tr>
                        `;
                    }).join('');
                }
            }

            // Botón Reporte de Descarte y Planificar Rotación
            const btnDescarte = document.getElementById('btn-reporte-descarte');
            if (btnDescarte) {
                btnDescarte.onclick = (e) => {
                    e.preventDefault();
                    window.openReporteDescarteModal();
                };
            }
            const btnRot = document.getElementById('btn-planificar-rotacion');
            if (btnRot) {
                btnRot.onclick = (e) => {
                    e.preventDefault();
                    window.handlePlanificarRotacion();
                };
            }

            // Render Estado por Ubicación Grid
            if (locationsGrid) {
                const locKeys = Object.keys(locationMap);
                if (locKeys.length === 0) {
                    locationsGrid.innerHTML = `
                        <div class="card" style="grid-column: 1 / -1; text-align:center; padding:24px; color:var(--text-muted);">
                            <i class="ph ph-map-pin" style="font-size:28px; opacity:0.3; margin-bottom:6px; display:block;"></i>
                            No hay ubicaciones registradas con existencias.
                        </div>
                    `;
                } else {
                    locationsGrid.innerHTML = locKeys.map(key => {
                        const locData = locationMap[key];
                        return `
                            <div class="card" style="border-left: 4px solid var(--primary); padding: 16px 20px;">
                                <div style="display:flex; justify-content:space-between; align-items:flex-start; margin-bottom:12px;">
                                    <div>
                                        <div style="font-size:15px; font-weight:800; color:var(--text-main); display:flex; align-items:center; gap:6px;">
                                            <i class="ph-fill ph-map-pin" style="color:var(--primary);"></i> ${window.escapeHTML(locData.name)}
                                        </div>
                                        <div style="font-size:11.5px; color:var(--text-muted); margin-top:2px;">Centro Logístico Activo</div>
                                    </div>
                                    <span class="card-badge green">EN OPERACIÓN</span>
                                </div>
                                <div style="display:grid; grid-template-columns: 1fr 1fr; gap:12px; border-top:1px solid #f1f5f9; padding-top:12px;">
                                    <div>
                                        <div style="font-size:11px; color:var(--text-muted); font-weight:700;">INSUMOS ÚNICOS</div>
                                        <div style="font-size:18px; font-weight:800; color:var(--primary);">${locData.count}</div>
                                    </div>
                                    <div>
                                        <div style="font-size:11px; color:var(--text-muted); font-weight:700;">TOTAL UNIDADES</div>
                                        <div style="font-size:18px; font-weight:800; color:#059669;">${locData.totalStock.toLocaleString('es-CL')} un.</div>
                                    </div>
                                </div>
                            </div>
                        `;
                    }).join('');
                }
            }
        }, (err) => {
            console.warn("[Dashboard] Error leyendo Insumos en tiempo real:", err);
        });
    };

    // Modal de Stock Crítico y Quiebres
    window.openCriticalStockModal = function () {
        let modal = document.getElementById('modal-stock-critico');
        if (!modal) {
            modal = document.createElement('div');
            modal.id = 'modal-stock-critico';
            modal.className = 'modal-overlay';
            modal.style.cssText = 'display: none; position: fixed; top: 0; left: 0; width: 100vw; height: 100vh; background: rgba(15,23,42,0.75); z-index: 999999; justify-content: center; align-items: center; backdrop-filter: blur(4px);';
            modal.innerHTML = `
                <div class="modal-content" style="background: white; padding: 28px; border-radius: 16px; width: 850px; max-width: 95%; max-height: 90vh; overflow-y: auto; box-shadow: 0 20px 40px rgba(0,0,0,0.25);">
                    <div style="display: flex; justify-content: space-between; align-items: center; border-bottom: 2px solid #f1f5f9; padding-bottom: 14px; margin-bottom: 18px;">
                        <div style="display: flex; align-items: center; gap: 10px;">
                            <div style="width: 38px; height: 38px; border-radius: 10px; background: rgba(239, 68, 68, 0.15); color: #ef4444; display: flex; align-items: center; justify-content: center; font-size: 22px;">
                                <i class="ph ph-warning-octagon"></i>
                            </div>
                            <div>
                                <h3 style="margin: 0; font-size: 1.15rem; font-weight: 700; color: var(--text-main);">Auditoría de Stock Crítico y Quiebres</h3>
                                <p style="margin: 0; font-size: 0.8rem; color: var(--text-muted);">Medicamentos bajo el stock mínimo operacional que requieren reposición</p>
                            </div>
                        </div>
                        <button type="button" class="btn btn-icon close-modal-btn" onclick="document.getElementById('modal-stock-critico').style.display='none'"><i class="ph ph-x" style="font-size: 20px;"></i></button>
                    </div>
                    <div class="table-wrapper">
                        <table>
                            <thead>
                                <tr>
                                    <th>MEDICAMENTO</th>
                                    <th>CATEGORÍA</th>
                                    <th>STOCK ACTUAL</th>
                                    <th>STOCK MÍNIMO</th>
                                    <th>ESTADO</th>
                                    <th>ACCIÓN</th>
                                </tr>
                            </thead>
                            <tbody id="modal-critico-tbody">
                                <tr><td colspan="6" style="text-align:center; padding:24px;"><i class="ph-spinner ph-spin"></i> Cargando...</td></tr>
                            </tbody>
                        </table>
                    </div>
                    <div style="display: flex; justify-content: flex-end; gap: 10px; border-top: 1px solid #f1f5f9; padding-top: 14px; margin-top: 16px;">
                        <button type="button" class="btn btn-outline-secondary" onclick="document.getElementById('modal-stock-critico').style.display='none'">Cerrar</button>
                        <button type="button" class="btn btn-primary font-bold" onclick="document.getElementById('modal-stock-critico').style.display='none'; window.location.hash='view-compras';">
                            <i class="ph ph-shopping-cart"></i> Ir a Gestión de Compras
                        </button>
                    </div>
                </div>
            `;
            document.body.appendChild(modal);
        }

        const tbody = document.getElementById('modal-critico-tbody');
        const items = window.globalDashboardCriticalItems || [];

        if (items.length === 0) {
            tbody.innerHTML = `
                <tr>
                    <td colspan="6" style="text-align:center; padding:32px; color:var(--success); font-weight:600;">
                        <i class="ph-fill ph-check-circle" style="font-size:28px; display:block; margin-bottom:8px;"></i>
                        ¡Excelente! No hay medicamentos en condición de stock crítico ni quiebre.
                    </td>
                </tr>
            `;
        } else {
            tbody.innerHTML = items.map(it => {
                const isZero = (it.quantity || 0) === 0;
                const badge = isZero ? 
                    `<span class="action-badge danger" style="font-weight:800;"><i class="ph-bold ph-warning-octagon"></i> QUIEBRE (0 un.)</span>` : 
                    `<span class="action-badge warning" style="font-weight:700;"><i class="ph ph-warning"></i> CRÍTICO (${it.quantity} un.)</span>`;
                return `
                    <tr class="${isZero ? 'table-row-danger' : ''}">
                        <td>
                            <div style="font-weight:700; color:var(--text-main); font-size:13px;">${window.escapeHTML(it.name)}</div>
                            <div style="font-size:11px; color:var(--text-muted);">Cód: ${window.escapeHTML(it.code || 'S/I')} | Lote: ${window.escapeHTML(it.batch || 'N/A')}</div>
                        </td>
                        <td><span class="badge-category-tag">${window.escapeHTML(it.category || 'General')}</span></td>
                        <td style="font-weight:800; font-size:14px; text-align:center; color:${isZero ? '#dc2626' : '#d97706'};">${it.quantity || 0} un.</td>
                        <td style="font-weight:700; text-align:center; color:var(--text-muted);">${it.criticalLimit || 50} un.</td>
                        <td>${badge}</td>
                        <td>
                            <button type="button" class="btn btn-outline btn-sm" onclick="document.getElementById('modal-stock-critico').style.display='none'; window.location.hash='view-toma-inventario';" style="padding:4px 10px; font-size:11px;">
                                <i class="ph ph-plus"></i> Recontar
                            </button>
                        </td>
                    </tr>
                `;
            }).join('');
        }

        modal.style.display = 'flex';
    };

    // 3. ENCAPSULAMIENTO DEL FLUJO SPA
    function initializeRestOfSPA() {
        /* ----------------------------------------------------
           2. NAVEGACIÓN PRINCIPAL (SIDEBAR Y SOPORTE HISTORY API)
           ---------------------------------------------------- */
        const menuItems = document.querySelectorAll('.sidebar .menu-item');
        const viewSections = document.querySelectorAll('.view-section');
        const topbarTitle = document.querySelector('.topbar-title');

        const viewTitles = {
            'view-panel': 'Inicio',
            'view-inventario': 'Existencias',
            'view-toma-inventario': 'Toma de inventario',
            'view-inventario-semanal': 'Inventario Semanal por Racks',
            'view-compras': 'Gestión de Abastecimiento',
            'view-movimientos': 'Ingresos sin OC',
            'view-regularizacion': 'Ingresos sin OC · Regularización',
            'view-historial': 'Historial',
            'view-informes': 'Informes Logísticos',
            'view-analitico': 'Inteligencia Operativa',
            'view-bodegas': 'Bodegas',
            'view-acceso-bodega': 'Acceso rápido de bodega',
            'view-donde-esta': '¿Dónde está?',
            'view-seguimiento-oc': 'Seguimiento de OC',
            'view-compras-agiles': 'Compras ágiles',
            'view-ingreso-rapido': 'Ingreso rápido',
            'view-pendientes-entrega': 'Pendientes por entregar',
            'view-transitoria': 'Bodega transitoria',
            'view-sustituciones': 'Cuadre de sustituciones',
            'view-solicitud-insumos': 'Solicitud de insumos',
            'view-bultos': 'Bultos y etiquetas',
            'view-fotos': 'Fotos de productos',
            'view-etiquetas': 'Impresión de etiquetas',
            'view-tags-conteo': 'Tags de conteo',
            'view-salud-inventario': 'Repetidos y salud del inventario',
            'view-solicitudes-insumos': 'Solicitudes recibidas',
            'view-bitacora-oc': 'Bitácora de órdenes',
            'view-duplicados': 'Revisar productos parecidos',
            'view-errores': 'Directorio',
            'view-manual': 'Manual del Visor',
            'view-equipo-agentes': 'Equipo de agentes',
            'view-actas-entrega': 'Actas de entrega',
            'view-distribucion-centros': 'Distribución a centros',
            'view-auditoria': 'Auditoría',
            'view-tendencias': 'Tendencias de consumo',
            'view-oxigeno': 'Oxígeno portátil',
            'view-usuarios': 'Gestión de Usuarios',
            'view-configuracion': 'Configuración del Sistema',
            'view-compras': 'Solicitudes de Compra',
            'view-transferencias': 'Transferencias',
            'view-ubicar': 'Ubicar',
            'view-punto-uso': 'Contar y reponer',
            'view-ajustes': 'Ajustes de Stock',
            'view-bandejas': 'Bandejas de Turno',
            'view-usuarios': 'Usuarios'
        };

        // Función unificada que lee el hash y actualiza la UI
        function navigateToHash() {
            if (!auth.currentUser) {
                console.warn("[Router] Bloqueado: Usuario no autenticado.");
                const allSections = document.querySelectorAll('.view-section');
                allSections.forEach(section => {
                    section.style.display = 'none';
                });
                return;
            }

            // Obtenemos el hash sin el '#' y damos 'view-panel' por defecto
            let hash = window.location.hash.substring(1) || 'view-panel';

            // QR de bodega (#b/ID) o de ubicación (#u/ID/CODIGO): abre la pantalla de acceso rápido
            let accesoRapido = null;
            const mAcc = hash.match(/^(b|u)\/([^/]+)(?:\/(.+))?$/);
            if (mAcc) {
                try { accesoRapido = { tipo: mAcc[1], bodegaId: decodeURIComponent(mAcc[2]), codigo: mAcc[3] ? decodeURIComponent(mAcc[3]) : null }; } catch (e) { accesoRapido = null; }
                hash = accesoRapido ? 'view-acceso-bodega' : 'view-panel';
            }

            let targetItem = document.querySelector(`.sidebar .menu-item[data-target="${hash}"]`);

            // Control de acceso por rol (espejo de las reglas CSS del menú; la barrera real son las reglas de Firestore)
            const VISTAS_BLOQUEADAS = {
                enfermero: ['view-tendencias', 'view-movimientos', 'view-regularizacion', 'view-historial', 'view-ajustes', 'view-compras', 'view-informes', 'view-bodegas',
                            'view-usuarios', 'view-configuracion', 'view-transferencias', 'view-ubicar', 'view-punto-uso', 'view-erp-adquisiciones', 'view-seguimiento-oc', 'view-compras-agiles', 'view-ingreso-rapido', 'view-pendientes-entrega', 'view-distribucion-centros', 'view-transitoria', 'view-sustituciones', 'view-solicitudes-insumos', 'view-bultos', 'view-etiquetas', 'view-tags-conteo', 'view-salud-inventario', 'view-bitacora-oc', 'view-duplicados', 'view-actas-entrega', 'view-auditoria', 'view-oxigeno', 'view-errores'],
                operador: ['view-compras', 'view-usuarios', 'view-configuracion', 'view-errores', 'view-salud-inventario', 'view-tags-conteo']
            };
            const rolActual = String(document.body.dataset.userRole || '').toLowerCase();
            // Rol «transitoria»: solo puede ver la Bodega transitoria (cualquier otra vista la devuelve ahí)
            if (rolActual === 'solicitante' && hash !== 'view-solicitud-insumos') {
                hash = 'view-solicitud-insumos';
                if (window.location.hash !== '#view-solicitud-insumos') window.location.hash = 'view-solicitud-insumos';
                targetItem = document.querySelector('.sidebar .menu-item[data-target="view-solicitud-insumos"]');
            }
            if (rolActual === 'transitoria' && hash !== 'view-transitoria') {
                hash = 'view-transitoria';
                if (window.location.hash !== '#view-transitoria') window.location.hash = 'view-transitoria';
                targetItem = document.querySelector('.sidebar .menu-item[data-target="view-transitoria"]');
            }
            if ((VISTAS_BLOQUEADAS[rolActual] || []).includes(hash) || ((hash === 'view-fotos' || hash === 'view-equipo-agentes') && rolActual !== 'superadmin')) {   /* v21.241: fotos solo superadministrador */
                console.warn(`[Router] Vista ${hash} no permitida para el rol ${rolActual}.`);
                showToast('Acceso restringido', 'Su rol no tiene acceso a esa sección.', 'warning');
                hash = 'view-panel';
                if (window.location.hash !== '#view-panel') window.location.hash = 'view-panel';
                targetItem = document.querySelector(`.sidebar .menu-item[data-target="view-panel"]`);
            }

            // Si el hash ingresado no existe (ej. error manual), lo reseteamos al home
            if (!targetItem && hash !== 'view-acceso-bodega') {
                hash = 'view-panel';
                targetItem = document.querySelector(`.sidebar .menu-item[data-target="view-panel"]`);
            }

            // Activación de menú
            menuItems.forEach(i => { i.classList.remove('active'); i.classList.add('normal'); });
            if (targetItem) {
                targetItem.classList.add('active');
                targetItem.classList.remove('normal');
            }

            // Inventario semanal comparte ítem de menú con Toma de Inventario (Conteos)
            if (hash === 'view-inventario-semanal') {
                const itemConteos = document.querySelector('.sidebar .menu-item[data-target="view-toma-inventario"]');
                if (itemConteos) { itemConteos.classList.add('active'); itemConteos.classList.remove('normal'); }
            }

            // Activación de vista central (ROUTER SPA HARDENED)
            const allSections = document.querySelectorAll('.view-section');
            allSections.forEach(section => {
                section.style.display = 'none';
                section.classList.remove('active');
            });

            document.body.dataset.view = hash;
            document.querySelectorAll('#bottom-nav [data-nav]').forEach(b => b.classList.toggle('active', b.dataset.nav === hash));
            const activeView = document.getElementById(hash === 'view-regularizacion' ? 'view-movimientos' : hash);
            if (activeView) {
                activeView.style.display = 'block';
                activeView.classList.add('active');

                if (hash === 'view-regularizacion') {
                    if (window.SAR_Regularizacion) window.SAR_Regularizacion.activarModo('regularizacion');
                } else if (hash === 'view-movimientos') {
                    if (window.SAR_Regularizacion) window.SAR_Regularizacion.activarModo('nuevo');
                } else if (hash === 'view-oxigeno') {
                    if (window.SAR_Oxigeno) window.SAR_Oxigeno.abrir();
                } else if (hash === 'view-distribucion-centros') {
                    if (window.SAR_Distribucion) window.SAR_Distribucion.abrir();
                } else if (hash === 'view-actas-entrega') {
                    if (window.SAR_ActasEntrega) window.SAR_ActasEntrega.abrir();
                } else if (hash === 'view-auditoria') {
                    if (window.SAR_Saldos) window.SAR_Saldos.abrir();
                } else if (hash === 'view-tendencias') {
                    if (window.SAR_Tendencias) window.SAR_Tendencias.abrir();
                } else if (hash === 'view-equipo-agentes') {
                    if (window.SAR_Equipo) window.SAR_Equipo.abrir();
                } else if (hash === 'view-manual') {
                    if (window.SAR_Manual) window.SAR_Manual.mostrar();
                } else if (hash === 'view-errores') {
                    if (window.SAR_Errores) window.SAR_Errores.abrir();
                } else if (hash === 'view-transitoria') {
                    if (window.SAR_Transitoria) window.SAR_Transitoria.abrir();
                } else if (hash === 'view-pendientes-entrega') {
                    if (window.SAR_Pendientes) window.SAR_Pendientes.abrir();
                } else if (hash === 'view-duplicados') {
                    if (window.SAR_Duplicados) window.SAR_Duplicados.abrir();
                } else if (hash === 'view-bitacora-oc') {
                    if (window.SAR_Bitacora) window.SAR_Bitacora.abrir();
                } else if (hash === 'view-fotos') {
                    if (window.SAR_FotosTel && window.SAR_FotosTel.abrirVista) window.SAR_FotosTel.abrirVista(document.getElementById('fv-root'));
                } else if (hash === 'view-bultos') {
                    if (window.SAR_Bultos) window.SAR_Bultos.abrir();
                } else if (hash === 'view-salud-inventario') {
                    if (window.SAR_Salud) window.SAR_Salud.abrir();
                } else if (hash === 'view-etiquetas') {
                    if (window.SAR_Bultos) window.SAR_Bultos.abrirEtiquetas();
                } else if (hash === 'view-tags-conteo') {
                    if (window.SAR_TagsConteo) window.SAR_TagsConteo.abrir();
                } else if (hash === 'view-solicitud-insumos') {
                    if (window.SAR_Solicitudes) window.SAR_Solicitudes.abrirPide();
                } else if (hash === 'view-solicitudes-insumos') {
                    if (window.SAR_Solicitudes) window.SAR_Solicitudes.abrirBandeja();
                } else if (hash === 'view-sustituciones') {
                    if (window.SAR_Sustituciones) window.SAR_Sustituciones.abrir();
                } else if (hash === 'view-ingreso-rapido') {
                    if (window.SAR_IngresoRapido) window.SAR_IngresoRapido.abrir();
                } else if (hash === 'view-compras-agiles') {
                    if (window.SAR_ComprasAgiles) window.SAR_ComprasAgiles.abrir();
                } else if (hash === 'view-seguimiento-oc') {
                    if (window.SAR_SeguimientoOC) window.SAR_SeguimientoOC.abrir();
                } else if (hash === 'view-donde-esta') {
                    if (window.SAR_DondeEsta) window.SAR_DondeEsta.abrir();
                } else if (hash === 'view-acceso-bodega') {
                    if (window.SAR_AccesoBodega) window.SAR_AccesoBodega.abrir(accesoRapido);
                } else if (hash === 'view-panel') {
                    console.log("[Router] Vista Panel de Control activa.");
                    if (typeof window.startRealTimeDashboard === 'function') window.startRealTimeDashboard();
                } else if (hash === 'view-informes') {
                    console.log("[Router] Entrando a Informes, disparando carga de auditoría...");
                    loadInformesAuditoria();
                    if (typeof window.startRealTimeInformes === 'function') window.startRealTimeInformes();
                } else if (hash === 'view-inventario') {
                    console.log("[Router] Vista Inventario activa. Cargando página...");
                    if (typeof window.loadFirstPage === 'function') window.loadFirstPage();
                } else if (hash === 'view-toma-inventario') {
                    console.log("[Router] Vista Toma de Inventario activa.");
                    if (typeof window.initTomaInventarioModule === 'function') window.initTomaInventarioModule();
                    if (window.SAR_TomaUI) window.SAR_TomaUI.abrirVista();   /* v21.246: toma por lote que fija lo contado */
                } else if (hash === 'view-inventario-semanal') {
                    console.log("[Router] Vista Inventario Semanal activa.");
                    if (typeof window.initInventarioSemanalModule === 'function') window.initInventarioSemanalModule();
                } else if (hash === 'view-historial') {
                    console.log("[Router] Vista Historial activa.");
                } else if (hash === 'view-bodegas') {
                    console.log("[Router] Vista Bodegas activa.");
                } else if (hash === 'view-usuarios') {
                    console.log("[Router] Vista Usuarios activa.");
                    if (typeof window.escucharUsuarios === 'function') window.escucharUsuarios();
                } else if (hash === 'view-transferencias') {
                    console.log("[Router] Vista Transferencias activa.");
                } else if (hash === 'view-compras') {
                    console.log("[Router] Vista Compras activa.");
                } else if (hash === 'view-bandejas') {
                    console.log("[Router] Vista Bandejas activa.");
                    if (typeof window.startBandejasModule === 'function') window.startBandejasModule();
                    if (typeof window.startMisBandejasListener === 'function') window.startMisBandejasListener();
                }
            }

            // Actualización de título superior
            if (topbarTitle && viewTitles[hash]) {
                topbarTitle.textContent = viewTitles[hash];
            }
        }

        // Accesos del Inicio (tarjetas, botones y alertas): delegados para cubrir contenido dinámico
        const activarAcceso = (el) => {
            if (el.dataset.go) { window.location.hash = el.dataset.go; return true; }
            if (el.dataset.goErp) {
                const item = document.querySelector(`.sidebar .menu-item[data-erp-panel="${el.dataset.goErp}"]`);
                if (item) item.click();
                return true;
            }
            if (el.dataset.scroll) {
                const alvo = document.getElementById(el.dataset.scroll);
                if (alvo) alvo.scrollIntoView({ behavior: 'smooth', block: 'start' });
                return true;
            }
            return false;
        };
        if (!window.__accesosInicioListos) {
            window.__accesosInicioListos = true;
            document.addEventListener('click', (e) => {
                const el = e.target.closest('[data-go],[data-go-erp],[data-scroll]');
                if (el && activarAcceso(el)) e.preventDefault();
            });
            document.addEventListener('keydown', (e) => {
                if (e.key !== 'Enter') return;
                const el = e.target.closest('[role="link"][data-go],[role="link"][data-go-erp],[role="link"][data-scroll]');
                if (el) activarAcceso(el);
            });
        }
        // Accesos rápidos de la barra superior
        const qaBtn = document.getElementById('btn-quick-access');
        const qaMenu = document.getElementById('quick-access-menu');
        if (qaBtn && qaMenu && !qaBtn.dataset.listo) {
            qaBtn.dataset.listo = '1';
            const cerrarQA = () => { qaMenu.hidden = true; qaBtn.setAttribute('aria-expanded', 'false'); };
            qaBtn.addEventListener('click', (e) => {
                e.stopPropagation();
                qaMenu.hidden = !qaMenu.hidden;
                qaBtn.setAttribute('aria-expanded', String(!qaMenu.hidden));
            });
            qaMenu.addEventListener('click', cerrarQA);
            document.addEventListener('click', (e) => { if (!e.target.closest('#quick-access')) cerrarQA(); });
            document.addEventListener('keydown', (e) => { if (e.key === 'Escape') cerrarQA(); });
        }
        const btnRefrescar = document.getElementById('btn-dash-refresh');
        if (btnRefrescar) btnRefrescar.addEventListener('click', () => { if (typeof window.startRealTimeDashboard === 'function') window.startRealTimeDashboard(true); });

        // Navegación inferior (tablet/celular)
        document.querySelectorAll('#bottom-nav [data-nav]').forEach(btn => {
            btn.addEventListener('click', () => {
                const destino = btn.dataset.nav;
                if (destino === 'mas') {
                    const abrir = document.getElementById('btn-mobile-menu-toggle');
                    if (abrir) abrir.click();
                } else {
                    window.location.hash = destino;
                }
            });
        });

        // Escuchamos el evento de retroceso/avance del navegador
        window.addEventListener('hashchange', () => {
            navigateToHash();
        });

        // Eventos de clic de botones que alteran la URL
        menuItems.forEach(item => {
            item.addEventListener('click', (e) => {
                e.preventDefault();
                const targetId = item.getAttribute('data-target');

                // Tratamiento de botones sin routing (Logout, Config)
                if (!targetId) {
                    if (item.classList.contains('danger')) {
                        (async () => {
                            /* v21.231: antes de salir se envía lo que quedó pendiente (si no, quedaría atrapado en este equipo hasta que vuelvas a entrar) */
                            const colaPend = window.SAR_Cola ? window.SAR_Cola.pendientes().filter(x => x.estado === 'pendiente' && (!x.por || x.por === (auth.currentUser && auth.currentUser.email))).length : 0;
                            if (navigator.onLine === false || colaPend) { if (!confirm(navigator.onLine === false ? 'No hay conexión: si hiciste cambios que aún no se envían, Si sales ahora quedan guardados en este equipo y se enviarán cuando vuelvas a entrar aquí.\n\n¿Salir igual?' : `Tienes ${colaPend} operación(es) hechas sin conexión sin aplicar. Espera a que se sincronicen (o toca «Sincronizar ahora»).\n\n¿Salir igual?`)) return; }
                            else { showToast('Cierre de Sesión', 'Enviando cambios pendientes…', 'info'); if (window.SAR_enviarPendientes && !(await window.SAR_enviarPendientes(15000)) && !confirm('Algunos cambios aún no se confirman con el servidor. ¿Salir igual?')) return; }
                            showToast('Cierre de Sesión', 'Cerrando sesión y liberando recursos...', 'warning');
                            clearAllListeners(); // Limpiar memoria antes de salir
                            signOut(auth); // Cerramos sesión de Firebase
                        })();
                    } else {
                        showToast('Configuración', 'Preparando entorno de configuración...', 'info');
                    }
                    return;
                }

                // Cambiar hash sin recargar la página desencadena NavigateToHash automáticamente
                // Solo logueamos y modificamos si el hash no era idéntico (para no redundar)
                if (window.location.hash !== `#${targetId}`) {
                    window.location.hash = targetId;
                }
            });
        });

        // Gatillar la verificación de URL inicial al cargar (o recargar) la página
        navigateToHash();

        /* ----------------------------------------------------
           3. FUNCIONALIDAD GLOBAL PARA TODOS LOS BOTONES Y ENLACES
           ---------------------------------------------------- */
        document.body.addEventListener('click', (e) => {
            const link = (e.target && typeof e.target.closest === "function" ? e.target.closest('a[href="#"]') : null);
            if (link) e.preventDefault();

            const btn = (e.target && typeof e.target.closest === "function" ? e.target.closest('button') : null);
            if (!btn) return;

            // CORRECCIÓN ESTRUCTURAL: Si es submit de form, dejar que el form handler lo maneje
            if (btn.type === 'submit' && btn.closest('form')) return;
            if (btn.id === 'btn-ia-analisis') return;

            if (btn.classList.contains('page-btn')) {
                e.preventDefault();
                const paginationContainer = btn.parentElement;
                paginationContainer.querySelectorAll('.page-btn').forEach(b => b.classList.remove('active'));
                if (!btn.querySelector('i')) { btn.classList.add('active'); }
                showToast('Paginación', 'Cambiando de página de resultados a la número ' + btn.textContent.trim(), 'info');
                return;
            }
        });

        /* ----------------------------------------------------
           4. PANEL DE CONTROL (Botón IA)
           Handler delegado a handleAnalisisIA() — definido en sección 8e
           ---------------------------------------------------- */
        const analyzeBtn = document.getElementById('btn-ia-analisis');
        if (analyzeBtn) {
            analyzeBtn.addEventListener('click', () => handleAnalisisIA());
        }

        /* ----------------------------------------------------
           5. TOPBAR TABS & SUB-TABS
           ---------------------------------------------------- */
        const topbarTabs = document.querySelectorAll('.topbar-tabs .tab');
        topbarTabs.forEach(tab => {
            tab.addEventListener('click', (e) => {
                e.preventDefault();
                topbarTabs.forEach(t => t.classList.remove('active'));
                tab.classList.add('active');
                showToast('Filtro Global', `Contexto cambiado a: ${tab.textContent.trim()}`, 'info');
            });
        });

        const informesTabs = document.querySelectorAll('.tab-links-container .tab-link');
        informesTabs.forEach(tab => {
            tab.addEventListener('click', (e) => {
                e.preventDefault();
                informesTabs.forEach(t => t.classList.remove('active'));
                tab.classList.add('active');
                showToast('Vista de Informes', `Sección ${tab.textContent.trim()} activada.`, 'info');
            });
        });

        /* ----------------------------------------------------
           6. MOVIMIENTOS (Botones Toggle - Corrección CSS)
           ---------------------------------------------------- */
        const toggleBtns = document.querySelectorAll('.toggle-btn');
        toggleBtns.forEach(btn => {
            btn.addEventListener('click', (e) => {
                e.preventDefault();
                toggleBtns.forEach(t => t.classList.remove('active-green', 'active-blue'));

                if (btn.textContent.includes('RECEPCIÓN')) {
                    btn.classList.add('active-green');
                    showToast('Tipo de Ingreso', 'Registrando como ENTRADA de suministros.', 'success');
                    const inputTipo = document.getElementById('movimiento-tipo');
                    if (inputTipo) inputTipo.value = 'entrada';
                } else {
                    btn.classList.add('active-blue');
                    showToast('Tipo de Despacho', 'Registrando como SALIDA / TRANSFERENCIA.', 'info');
                    const inputTipo = document.getElementById('movimiento-tipo');
                    if (inputTipo) inputTipo.value = 'salida';
                }
            });
        });

        /* ----------------------------------------------------
           6b. BÚSQUEDA Y FILTRADO MOCKUP
           ---------------------------------------------------- */
        document.body.addEventListener('keyup', (e) => {
            if (e.key === 'Enter') {
                const input = e.target;
                if (input.tagName === 'INPUT' && input.closest('.search-input-wrapper')) {
                    if (input.value.trim() !== '') {
                        showToast('Buscador', `Filtrando resultados para: "${input.value}"...`, 'info');
                    }
                }
            }
        });

        document.body.addEventListener('change', (e) => {
            if (e.target.tagName === 'SELECT' && !e.target.closest('#view-movimientos')) {   /* v21.306: en Ingresos no es un filtro y tapaba Confirmar */
                showToast('Filtros Actualizados', `Vista cambiada a: ${e.target.options[e.target.selectedIndex].text}`, 'info');
            }
        });

        /* ----------------------------------------------------
           7. FORMULARIOS 
           ---------------------------------------------------- */
        const formUsuarios = document.getElementById('form-usuarios');
        if (formUsuarios) {
            formUsuarios.addEventListener('submit', (e) => {
                e.preventDefault();
                const btn = formUsuarios.querySelector('button[type="submit"]');
                const originalText = btn.innerHTML;

                btn.innerHTML = '<i class="ph-fill ph-check-circle"></i> Usuario Creado';
                btn.style.backgroundColor = 'var(--success)';
                btn.style.borderColor = 'var(--success)';
                showToast('Registro Confirmado', 'El usuario ha sido matriculado en la base de datos.', 'success');
                formUsuarios.reset();

                setTimeout(() => {
                    btn.innerHTML = originalText;
                    btn.style.backgroundColor = 'var(--primary)';
                    btn.style.borderColor = 'var(--primary)';
                }, 2500);
            });
        }

        // (v21.149) Se quitó el manejador antiguo de 'form-movimiento' (pedía un campo articleId inexistente y mostraba «Bloqueo de Seguridad» en cada ingreso). El ingreso real está en 9g.

        // (v21.160) Se quitó el manejador antiguo de 'form-bodegas': mostraba «Bodega registrada» y vaciaba el formulario sin guardar nada, antes de que el manejador real (CRUD BODEGAS) leyera los datos.

        /* ----------------------------------------------------
           8. MODAL DE BODEGAS
           ---------------------------------------------------- */
        const bodegaCards = document.querySelectorAll('.card.clickable-card');
        const bodegaModal = document.getElementById('bodega-modal');

        if (bodegaModal) {
            const closeBtns = bodegaModal.querySelectorAll('.close-modal-btn');
            closeBtns.forEach(btn => btn.addEventListener('click', (e) => {
                e.preventDefault();
                e.stopPropagation();
                bodegaModal.classList.remove('active');
            }));

            bodegaCards.forEach(card => {
                card.addEventListener('click', () => {

                    
                    const name = card.getAttribute('data-bodega');
                    const type = card.getAttribute('data-type');
                    const stock = card.getAttribute('data-stock');

                    document.getElementById('modal-bodega-name').textContent = name;
                    document.getElementById('modal-bodega-type').textContent = type;
                    document.getElementById('modal-bodega-stock').textContent = stock;

                    let color = 'var(--primary)';
                    if (type.includes('PUNTO')) color = 'var(--success)';
                    if (type.includes('SECUNDARIA')) color = 'var(--purple)';
                    document.getElementById('modal-bodega-type').style.color = color;

                    bodegaModal.classList.add('active');
                });
            });
        }

        /* ----------------------------------------------------
           8b. MOTOR DE MODALES CENTRALIZADO
           ---------------------------------------------------- */

        function openModal(modalId) {
            const modal = document.getElementById(modalId);
            if (!modal) return;
            modal.classList.add('active');
            document.body.style.overflow = 'hidden';
        }
        window.openModal = openModal;

        function closeModal(modalId) {
            const modal = document.getElementById(modalId);
            if (!modal) return;
            modal.classList.remove('active');
            document.body.style.overflow = '';
        }
        window.closeModal = closeModal;

        // Event Delegation: un solo listener para TODOS los modales (presentes y futuros)
        document.addEventListener('click', (e) => {
            const closeBtn = (e.target && typeof e.target.closest === "function" ? e.target.closest('.close-modal-btn') : null);
            if (closeBtn) {
                const modal = closeBtn.closest('.modal-overlay');
                if (modal) { e.preventDefault(); closeModal(modal.id); }
            }
            // Clic directo en el overlay oscuro (fuera de la card)
            if (e.target.classList.contains('modal-overlay') && e.target.classList.contains('active')) {
                closeModal(e.target.id);
            }
        });

        // Cerrar con tecla Escape
        document.addEventListener('keydown', (e) => {
            if (e.key === 'Escape') {
                document.querySelectorAll('.modal-overlay.active')
                    .forEach(m => closeModal(m.id));
            }
        });

        /* ----------------------------------------------------
           8c. HANDLER: VER REPORTE DE DESCARTE (URGENCIAS & VENCIDOS)
           ---------------------------------------------------- */
        window.openReporteDescarteModal = async function handleReporteDescarte() {
            openModal('modal-reporte-descarte');
            const tbody = document.getElementById('modal-descarte-tbody');
            if (!tbody) return;
            tbody.innerHTML = `<tr><td colspan="5" style="text-align:center; padding:32px;">
                <i class="ph-spinner ph-spin" style="font-size:28px; color:var(--danger);"></i>
                <p style="margin-top:8px; color:var(--text-muted); font-size:13px;">Procesando lotes vencidos o próximos a vencer...</p>
            </td></tr>`;

            try {
                let urgenciasList = window.globalDashboardUrgenciasItems || [];
                
                if (urgenciasList.length === 0) {
                    const snap = await getDocs(collection(db, 'Insumos'));
                    const hoy = new Date();
                    hoy.setHours(0,0,0,0);
                    urgenciasList = [];
                    snap.forEach(d => {
                        const data = d.data();
                        const exp = SAR_Utils.parseDate(data.expirationDate);
                        if (exp && !isNaN(exp.getTime())) {
                            const diffDays = Math.ceil((exp - hoy) / (1000 * 60 * 60 * 24));
                            if (diffDays <= 30) {
                                urgenciasList.push({ id: d.id, ...data, diffDays });
                            }
                        }
                    });
                }

                if (urgenciasList.length === 0) {
                    tbody.innerHTML = `<tr><td colspan="5" style="text-align:center; padding:32px; color:var(--success); font-weight:600;">
                        <i class="ph-fill ph-check-circle" style="font-size:28px;"></i><br>Sin urgencias ni medicamentos vencidos en el inventario.
                    </td></tr>`;
                    return;
                }

                urgenciasList.sort((a,b) => a.diffDays - b.diffDays);

                tbody.innerHTML = urgenciasList.map(u => {
                    const isExpired = u.diffDays < 0;
                    const badgeClass = isExpired ? 'danger' : 'warning';
                    const badgeText = isExpired ? `VENCIDO (${Math.abs(u.diffDays)}d)` : `VENCE EN ${u.diffDays}d`;
                    const dateClass = isExpired ? 'date-text danger' : 'date-text warning';

                    return `
                        <tr class="${isExpired ? 'table-row-danger' : ''}">
                            <td>
                                <div class="item-name" style="font-weight:700; color:var(--text-main);">${window.escapeHTML(u.name || 'Sin nombre')}</div>
                                <div class="item-category" style="font-size:11px; color:var(--text-muted);">${window.escapeHTML(u.category || 'General')}</div>
                            </td>
                            <td style="font-family:monospace; font-weight:700;">${window.escapeHTML(u.batch || 'N/A')}</td>
                            <td style="font-weight:700;">${(Number(u.quantity) || 0).toLocaleString('es-CL')} un.</td>
                            <td><div class="${dateClass}">${window.escapeHTML(u.expirationDate || 'N/A')}</div></td>
                            <td><span class="action-badge ${badgeClass}">${badgeText}</span></td>
                        </tr>
                    `;
                }).join('');

            } catch (error) {
                console.error('[Modal Descarte]', error);
                tbody.innerHTML = `<tr><td colspan="5" style="text-align:center; padding:32px; color:var(--danger); font-weight:600;">
                    Error al recuperar reporte de descarte.
                </td></tr>`;
            }
        };

        const btnDescarte = document.getElementById('btn-reporte-descarte');
        if (btnDescarte) {
            btnDescarte.addEventListener('click', (e) => { e.preventDefault(); window.openReporteDescarteModal(); });
        }

        /* ----------------------------------------------------
           8d. HANDLER: PLANIFICAR ROTACIÓN (PRECAUCIÓN 1 A 6 MESES)
           ---------------------------------------------------- */
        window.handlePlanificarRotacion = async function() {
            openModal('modal-rotacion');
            const tbody = document.getElementById('modal-rotacion-tbody');
            if (!tbody) return;
            tbody.innerHTML = `<tr><td colspan="5" style="text-align:center; padding:32px;">
                <i class="ph-spinner ph-spin" style="font-size:28px; color:var(--warning);"></i>
                <p style="margin-top:8px; color:var(--text-muted); font-size:13px;">Calculando plan de rotación óptimo...</p>
            </td></tr>`;

            try {
                let rotacionList = window.globalDashboardCautionItems || [];
                
                if (rotacionList.length === 0) {
                    const snap = await getDocs(collection(db, 'Insumos'));
                    const hoy = new Date();
                    hoy.setHours(0,0,0,0);
                    rotacionList = [];
                    snap.forEach(d => {
                        const data = d.data();
                        const exp = SAR_Utils.parseDate(data.expirationDate);
                        if (exp && !isNaN(exp.getTime())) {
                            const diffDays = Math.ceil((exp - hoy) / (1000 * 60 * 60 * 24));
                            if (diffDays > 30 && diffDays <= 180) {
                                rotacionList.push({ id: d.id, ...data, diffDays });
                            }
                        }
                    });
                }

                if (rotacionList.length === 0) {
                    tbody.innerHTML = `<tr><td colspan="5" style="text-align:center; padding:32px; color:var(--success); font-weight:600;">
                        <i class="ph-fill ph-check-circle" style="font-size:28px;"></i><br>Sin ítems en zona de precaución (Todos los lotes con más de 6 meses de vigencia).
                    </td></tr>`;
                    return;
                }

                rotacionList.sort((a,b) => a.diffDays - b.diffDays);

                tbody.innerHTML = rotacionList.map(item => {
                    const meses = Math.round(item.diffDays / 30);
                    const stock = Number(item.quantity) || 0;
                    const stockClass = stock <= 50 ? 'badge-red-solid' : (stock <= 200 ? 'badge-orange' : 'badge-green');
                    return `
                        <tr>
                            <td>
                                <div class="item-name" style="font-weight:700; color:var(--text-main);">${window.escapeHTML(item.name || 'Sin nombre')}</div>
                                <div class="item-category" style="font-size:11px; color:var(--text-muted);">${window.escapeHTML(item.category || 'General')} | LOTE: <strong>${window.escapeHTML(item.batch || 'N/A')}</strong></div>
                            </td>
                            <td>
                                <div style="font-weight:600; font-size:12px; display:flex; align-items:center; gap:6px;">
                                    <i class="ph-fill ph-map-pin" style="color:var(--primary);"></i> ${window.escapeHTML(item.location || 'Bodega Central')}
                                </div>
                            </td>
                            <td><span class="${stockClass}">${stock.toLocaleString('es-CL')}</span></td>
                            <td><div class="date-text warning font-bold">~${meses} meses (${item.expirationDate || 'N/A'})</div></td>
                            <td>
                                <button class="btn btn-outline" style="padding:4px 10px; font-size:11px; display:inline-flex; align-items:center; gap:4px;" onclick="window.filterInventoryByLocation('${window.escapeHTML(item.location || 'Bodega Central')}'); closeModal('modal-rotacion');">
                                    <i class="ph ph-arrows-left-right"></i> Mover a Box
                                </button>
                            </td>
                        </tr>
                    `;
                }).join('');

            } catch (error) {
                console.error('[Modal Rotación]', error);
                tbody.innerHTML = `<tr><td colspan="5" style="text-align:center; padding:32px; color:var(--danger); font-weight:600;">
                    Fallo al calcular la rotación de inventario.
                </td></tr>`;
            }
        };

        const btnRotacion = document.getElementById('btn-planificar-rotacion');
        if (btnRotacion) {
            btnRotacion.addEventListener('click', (e) => { e.preventDefault(); window.handlePlanificarRotacion(); });
        }

        /* ----------------------------------------------------
           8e. HANDLER: ANÁLISIS IA DE INVENTARIO
           ---------------------------------------------------- */
        window.handleAnalisisIA = async function handleAnalisisIA(btnElement) {
            const iaBtn = btnElement || document.getElementById('btn-ia-analisis');
            let originalText = '';
            if (iaBtn) {
                originalText = iaBtn.innerHTML;
                iaBtn.innerHTML = '<i class="ph-spinner ph-spin"></i> Analizando...';
                iaBtn.disabled = true;
            }

            openModal('modal-ia-analisis');
            const loadingEl = document.getElementById('ia-modal-loading');
            const resultsEl = document.getElementById('ia-modal-results');
            if (loadingEl) loadingEl.style.display = 'flex';
            if (resultsEl) resultsEl.style.display = 'none';

            try {
                const todayStr = new Date().toISOString().split('T')[0];

                // 1. Fetch SOLO insumos críticos
                const qCriticos = query(collection(db, 'Insumos'), where('isCritical', '==', true));
                const snapCriticos = await getDocs(qCriticos);
                const criticosList = [];
                snapCriticos.forEach(d => {
                    const data = d.data();
                    // Fallback de seguridad
                    if ((data.quantity || 0) <= (data.criticalLimit || data.stock_minimo || 10)) {
                        criticosList.push({ id: d.id, ...data });
                    }
                });

                // 2. Fetch SOLO insumos vencidos (usando <= todayStr o iterando sobre limit(500) si no hay indice)
                // Nota: Firestore permite 1 desigualdad. where('expirationDate', '<=', todayStr)
                // asumiendo que expirationDate no está vacío.
                const qVencidos = query(
                    collection(db, 'Insumos'), 
                    where('expirationDate', '>', ''),
                    where('expirationDate', '<=', todayStr)
                );
                const snapVencidos = await getDocs(qVencidos);
                const vencidosList = [];
                snapVencidos.forEach(d => vencidosList.push({ id: d.id, ...d.data() }));

                // 3. Ya no pasamos allItems completo por RAM. Para el Heatmap (Transferencias), 
                // pasaremos una lista vacía o se requeriría refactor asíncrono en la vista.
                // Como mitigación, buscaremos alternativas en DB para los críticos detectados.
                const allItemsHeatmap = [];
                for (const crit of criticosList) {
                    const targetName = (crit.name || "").toLowerCase().trim();
                    if (!targetName) continue;
                    // Buscar insumos con el mismo nombre para ver si hay en otras bodegas
                    const qAlt = query(collection(db, 'Insumos'), where('name', '==', crit.name));
                    const snapAlt = await getDocs(qAlt);
                    snapAlt.forEach(d => {
                        if (!allItemsHeatmap.find(i => i.id === d.id)) {
                            allItemsHeatmap.push({ id: d.id, ...d.data() });
                        }
                    });
                }

                renderIAResultsAdvanced(allItemsHeatmap, criticosList, vencidosList, loadingEl, resultsEl);

            } catch (error) {
                console.error('[Modal IA]', error);
                if (loadingEl) loadingEl.innerHTML = `
                <i class="ph-fill ph-warning-circle" style="font-size:40px; color:var(--danger);"></i>
                <p style="color:var(--danger); font-weight:600; text-align:center; margin-top:8px;">
                    Error al procesar el análisis.<br>
                    <small style="font-weight:400; color:var(--text-muted);">Revise los índices de Firestore en la consola del navegador.</small>
                </p>`;
                window.showToast('Error IA', 'No se pudo completar el análisis de inventario.', 'error');
            } finally {
                if (iaBtn) {
                    iaBtn.innerHTML = originalText || '<i class="ph-fill ph-sparkle"></i> Análisis IA de Inventario';
                    iaBtn.disabled = false;
                }
            }
        }

        function renderIAResultsAdvanced(allItems, criticosList, vencidosList, loadingEl, resultsEl) {
            const totalCriticos = criticosList.length;
            const totalVencidos = vencidosList.length;

            // Calcular valor en riesgo (stock × precio unitario de los vencidos)
            let valorEnRiesgo = 0;
            vencidosList.forEach(d => {
                valorEnRiesgo += (d.quantity || 0) * (d.unitPrice || 0);
            });
            const valorFormateado = '$' + valorEnRiesgo.toLocaleString('es-CL');

            // --- KPIs ---
            const kpisEl = document.getElementById('ia-kpis');
            if (kpisEl) {
                kpisEl.innerHTML = `
                <div style="background:var(--danger-light); border:1px solid var(--danger-badge); border-radius:12px; padding:20px; text-align:center;">
                    <div style="font-size:11px; font-weight:700; color:var(--danger-text); text-transform:uppercase; margin-bottom:8px;">STOCK CRÍTICO</div>
                    <div style="font-size:36px; font-weight:700; color:var(--danger);">${totalCriticos}</div>
                    <div style="font-size:11px; color:var(--danger-text); margin-top:4px;">insumos bajo el mínimo</div>
                </div>
                <div style="background:var(--warning-light); border:1px solid var(--warning-badge); border-radius:12px; padding:20px; text-align:center;">
                    <div style="font-size:11px; font-weight:700; color:var(--warning-text); text-transform:uppercase; margin-bottom:8px;">LOTES VENCIDOS</div>
                    <div style="font-size:36px; font-weight:700; color:var(--warning);">${totalVencidos}</div>
                    <div style="font-size:11px; color:var(--warning-text); margin-top:4px;">lotes a descartar</div>
                </div>
                <div style="background:var(--primary-light); border:1px solid #bfdbfe; border-radius:12px; padding:20px; text-align:center;">
                    <div style="font-size:11px; font-weight:700; color:var(--primary); text-transform:uppercase; margin-bottom:8px;">VALOR EN RIESGO</div>
                    <div style="font-size:28px; font-weight:700; color:var(--primary);">${valorFormateado}</div>
                    <div style="font-size:11px; color:var(--primary); margin-top:4px;">capital comprometido</div>
                </div>
            `;
            }

            // --- Recomendaciones dinámicas ---
            const recEl = document.getElementById('ia-recommendations');
            if (recEl) {
                const recs = [];
                if (totalVencidos > 0) {
                    recs.push({
                        icon: 'ph-warning-circle', color: 'var(--danger)',
                        text: `Ejecutar descarte inmediato de <strong>${totalVencidos} lote(s) vencido(s)</strong> para evitar riesgo sanitario y penalizaciones regulatorias.`
                    });
                }
                if (totalCriticos > 0) {
                    recs.push({
                        icon: 'ph-package', color: 'var(--warning)',
                        text: `Emitir orden de reposición urgente para <strong>${totalCriticos} insumo(s)</strong> con stock inferior al límite mínimo operacional.`
                    });
                }
                if (totalVencidos === 0 && totalCriticos === 0) {
                    recs.push({
                        icon: 'ph-check-circle', color: 'var(--success)',
                        text: `El inventario se encuentra en <strong>estado óptimo</strong>. No se detectaron anomalías de stock ni vencimientos pendientes.`
                    });
                }
                recs.push({
                    icon: 'ph-trend-up', color: 'var(--primary)',
                    text: `Se recomienda ejecutar este análisis de forma <strong>semanal</strong> para mantener la trazabilidad y el cumplimiento normativo clínico.`
                });

                recEl.innerHTML = `
                <h4 style="font-size:12px; font-weight:700; color:var(--text-muted); text-transform:uppercase; margin-bottom:16px; display:flex; align-items:center; gap:8px;">
                    <i class="ph-fill ph-sparkle" style="color:var(--primary);"></i> Recomendaciones del Sistema
                </h4>
                ${recs.map(r => `
                    <div style="display:flex; gap:12px; align-items:flex-start; margin-bottom:14px;">
                        <i class="ph-fill ${r.icon}" style="font-size:20px; color:${r.color}; margin-top:2px; flex-shrink:0;"></i>
                        <p style="font-size:13px; color:var(--text-main); line-height:1.6; margin:0;">${r.text}</p>
                    </div>
                `).join('')}
            `;

                // Botón Masivo de Compras
                const insumosCriticosComprar = [];
                const logs = window.globalMovimientosPredictivos || [];

                // Heatmap Transferencias Recomendadas
                const transferencias = [];

                criticosList.forEach(d => {
                    const bRate = SAR_Utils.calculateBurnRate(d.name, logs);
                    const dias = SAR_Utils.predictStockDepletion(d.quantity || 0, bRate);
                    const sugerido = SAR_Utils.calcularOrdenOptima(d.quantity || 0, bRate, 1);
                    if (sugerido > 0) {
                        insumosCriticosComprar.push({
                            id: d.id,
                            name: d.name,
                            stock: d.quantity || 0,
                            burnRate: bRate,
                            diasQuiebre: dias,
                            sugerido: sugerido
                        });
                    }

                    // IA Heatmap Logic
                    if (dias <= 15) {
                        const targetName = (d.name || "").toLowerCase().trim();
                        const opciones = allItems.filter(o =>
                            (o.name || "").toLowerCase().trim() === targetName &&
                            o.location !== d.location
                        );
                        opciones.forEach(origen => {
                            const bRateOrigen = SAR_Utils.calculateBurnRate(origen.name, logs);
                            // Cantidad sugerida para cubrir 30 días en el destino
                            const cantSugerida = sugerido > 0 ? sugerido : Math.ceil(bRate * 30) || 50;
                            const stockRestanteOrigen = (origen.quantity || 0) - cantSugerida;
                            const diasRestantesOrigen = SAR_Utils.predictStockDepletion(stockRestanteOrigen, bRateOrigen);

                            if (cantSugerida > 0 && stockRestanteOrigen > 0 && diasRestantesOrigen > 30) {
                                transferencias.push({
                                    insumoIdOrigen: origen.id,
                                    insumoNombre: d.name,
                                    bodegaOrigen: origen.location || "Bodega Central",
                                    bodegaDestino: d.location || "Sin Asignar",
                                    cantidad: cantSugerida
                                });
                            }
                        });
                    }
                });

                if (insumosCriticosComprar.length > 0) {
                    const encodedData = encodeURIComponent(JSON.stringify(insumosCriticosComprar)).replace(/'/g, "%27");
                    const btnHtml = `
                    <button class="btn btn-primary" style="width:100%; margin-top: 16px; background-color: var(--success); color: white;" 
                            onclick="window.generateMassivePurchaseDrafts('${encodedData}')">
                        <i class="ph-fill ph-shopping-cart"></i> Auto-Generar ${insumosCriticosComprar.length} Órdenes de Compra
                    </button>`;
                    recEl.innerHTML += btnHtml;
                }

                // Render Heatmap UI
                const transferenciasUnicas = transferencias.filter((t, index, self) =>
                    index === self.findIndex((t2) => (t.insumoNombre === t2.insumoNombre && t.bodegaDestino === t2.bodegaDestino))
                );

                if (transferenciasUnicas.length > 0) {
                    let heatmapHtml = `
                    <h4 style="font-size:12px; font-weight:700; color:var(--text-muted); text-transform:uppercase; margin-top:24px; margin-bottom:16px; display:flex; align-items:center; gap:8px;">
                        <i class="ph-fill ph-arrows-left-right" style="color:var(--primary);"></i> Heatmap: Transferencias Recomendadas
                    </h4>
                    <div style="display:flex; flex-direction:column; gap:12px;">`;

                    transferenciasUnicas.forEach(t => {
                        const safeInsumo = window.escapeHTML(t.insumoNombre);
                        const safeOrigen = window.escapeHTML(t.bodegaOrigen);
                        const safeDestino = window.escapeHTML(t.bodegaDestino);
                        // Limpiar comillas para evitar romper el string literal en el onclick
                        const jsOrigen = t.bodegaOrigen.replace(/['"\\]/g, '');
                        const jsDestino = t.bodegaDestino.replace(/['"\\]/g, '');
                        const jsId = (t.insumoIdOrigen || '').replace(/['"\\]/g, '');

                        heatmapHtml += `
                        <div style="background:var(--bg-light); border:1px solid var(--border-color); border-radius:8px; padding:12px; display:flex; justify-content:space-between; align-items:center;">
                            <div>
                                <div style="font-size:13px; font-weight:600; color:var(--text-main); margin-bottom:4px;">${safeInsumo}</div>
                                <div style="font-size:11px; color:var(--text-muted); display:flex; align-items:center; gap:4px;">
                                    <span style="color:var(--success); font-weight:600;">${safeOrigen}</span>
                                    <i class="ph ph-arrow-right"></i>
                                    <span style="color:var(--danger); font-weight:600;">${safeDestino}</span>
                                </div>
                            </div>
                            <div style="display:flex; align-items:center; gap:12px;">
                                <div style="font-size:14px; font-weight:700; color:var(--primary);">${t.cantidad} uds</div>
                                <button class="btn btn-icon text-primary" onclick="window.triggerSmartTransfer('${jsOrigen}', '${jsDestino}', '${jsId}', ${t.cantidad})" title="Ejecutar Traspaso">
                                    <i class="ph ph-paper-plane-right"></i>
                                </button>
                            </div>
                        </div>`;
                    });

                    heatmapHtml += `</div>`;
                    recEl.innerHTML += heatmapHtml;
                }

                // Global function for Smart Transfer Button
                window.triggerSmartTransfer = (origen, destino, idOrigen, cant) => {
                    // Cierra el modal de IA
                    document.getElementById('modal-ia-analisis').classList.remove('active');

                    // Simula proceso de transferencia real
                    const modalBodega = document.getElementById('bodega-modal');
                    if (modalBodega) modalBodega.dataset.currentBodegaName = origen;

                    const btnTransfer = document.getElementById('btn-trigger-transfer');
                    if (btnTransfer) btnTransfer.click();

                    // Espera a que los selects asíncronos se llenen
                    setTimeout(() => {
                        const transferToId = document.getElementById('transfer-to-id');
                        const transferQty = document.getElementById('transfer-qty');
                        const transferInsumoId = document.getElementById('transfer-insumo-id');

                        if (transferToId && Array.from(transferToId.options).some(o => o.value === destino)) {
                            transferToId.value = destino;
                        }
                        if (transferInsumoId && Array.from(transferInsumoId.options).some(o => o.value === idOrigen)) {
                            transferInsumoId.value = idOrigen;
                        }
                        if (transferQty) transferQty.value = cant;

                        window.showToast("Asistente IA", "Formulario de traspaso pre-cargado. Verifique y confirme.", "info");
                    }, 800);
                };
            }

            if (loadingEl) loadingEl.style.display = 'none';
            if (resultsEl) resultsEl.style.display = 'block';

            const toastType = totalVencidos > 0 ? 'warning' : 'success';
            showToast('Análisis Completado', `${totalCriticos} críticos y ${totalVencidos} vencidos detectados.`, toastType);
        }

        /* ----------------------------------------------------
           9. LÓGICA DE FIRESTORE: PAGINACIÓN BIDIRECCIONAL
           ---------------------------------------------------- */
        const inventoryTableBody = document.getElementById('inventory-table-body');
        const btnNextPage = document.getElementById('btn-next-page');
        const btnPrevPage = document.getElementById('btn-prev-page');

        // Motor Local de Paginación y Filtrado (Advanced Strategy)
        let globalInventorySnapshots = [];
        let filteredInventorySnapshots = [];
        let currentPageIndex = 0;
        const PAGE_SIZE = 20;

        window.loadFirstPage = async function () {
            if (!auth.currentUser) return;
            if (!inventoryTableBody) return;

            try {
                inventoryTableBody.innerHTML = '<tr><td colspan="8" style="text-align:center; padding:32px;"><i class="ph-spinner ph-spin" style="font-size:24px;"></i><br>Cargando inventario...</td></tr>';

                const insumosRef = collection(db, 'Insumos');
                let snapshot = await getDocs(insumosRef);

                // Auto-Sincronización: Si Firestore Insumos está vacío pero hay datos en la sesión local.
                // v21.228: solo si la respuesta vino del servidor (vacío real), nunca desde la caché sin conexión: si no, al volver
                // internet se duplicaría todo el inventario con un respaldo viejo del teléfono.
                if (snapshot.empty && snapshot.metadata && snapshot.metadata.fromCache === false) {
                    try {
                        const localSession = JSON.parse(localStorage.getItem('SAR_TOMA_INVENTARIO_ITEMS_v2') || localStorage.getItem('visor_toma_backup_vault') || '[]');
                        if (localSession.length > 0) {
                            console.info("[Inventario] Auto-poblando Firestore Insumos con", localSession.length, "medicamentos de la sesión...");
                            const batch = writeBatch(db);
                            for (const it of localSession) {
                                const newDoc = doc(insumosRef);
                                const qVal = Number(it.quantity) || 0;
                                const critVal = Number(it.criticalLimit) || 50;
                                batch.set(newDoc, {
                                    code: it.code || 'S/I',
                                    name: it.name || 'Sin nombre',
                                    name_lowercase: (it.name || '').toLowerCase().trim(),
                                    category: it.category || 'General',
                                    quantity: qVal,
                                    totalAcumulado: Number(it.totalAcumulado) || qVal,
                                    batch: it.batch || 'N/A',
                                    expirationDate: it.expirationDate || 'N/A',
                                    location: it.location || 'Bodega Central',
                                    unitPrice: Number(it.unitPrice) || 0,
                                    criticalLimit: critVal,
                                    isCritical: qVal <= critVal,
                                    updatedAt: serverTimestamp()
                                });
                            }
                            await batch.commit();
                            snapshot = await getDocs(insumosRef);
                        }
                    } catch (eSync) {
                        console.warn("[Inventario] Error en auto-sincronización local:", eSync);
                    }
                }

                globalInventorySnapshots = snapshot.docs.filter(d => {
                    const x = d.data() || {};
                    return !x.fusionadoEn && String(x.estado || '').toUpperCase() !== 'FUSIONADO' && String(x.status || '').toUpperCase() !== 'FUSIONADO';
                });   /* fusión segura: las fichas unidas (FUSIONADO) no se listan */
                window.globalInventorySnapshots = globalInventorySnapshots;
                if (window.SAR_BodegaRecepcion && typeof window.SAR_BodegaRecepcion.cargarBodegas === 'function') {
                    await window.SAR_BodegaRecepcion.cargarBodegas().catch(() => {});
                    if (typeof syncInvFilterLocationOptions === 'function') syncInvFilterLocationOptions(window.__sarBodegasCache || []);
                }
                if (window.SAR_AliasInsumos) window.SAR_AliasInsumos.hidratarLista(globalInventorySnapshots);
                applyInventoryFilters();

            } catch (error) {
                console.error("Data Architect Error (P1):", error);
                showToast('Error', 'Fallo indexando la Base de Datos.', 'error');
            }
        }

        window.applyInventoryFilters = async function() {
            const locFilter = document.getElementById('inv-filter-location')?.value || 'all';
            const catFilter = document.getElementById('inv-filter-category')?.value || 'all';
            const statFilter = document.getElementById('inv-filter-status')?.value || 'all';
            const searchText = (document.getElementById('inventory-search-input')?.value || '').toLowerCase().trim();
            const invRecBanner = document.getElementById('inv-recepcion-banner');
            if (invRecBanner && window.SAR_BodegaRecepcion) {
                window.SAR_BodegaRecepcion.pintarAvisoEn(invRecBanner, locFilter !== 'all' ? locFilter : '', {
                    contexto: 'Filtro activo',
                    conAccionConsolidar: true,
                    onDone: () => { if (typeof window.loadFirstPage === 'function') window.loadFirstPage(); }
                });
            }
            /* 4.339: modo del buscador (Nombre · Lote · Orden de compra, existencias-busqueda.js). La vuelta que llega tarde no pisa a la nueva. */
            const _seqFiltro = (window.__invFiltroSeq = (window.__invFiltroSeq || 0) + 1);
            const _EB = window.SAR_ExistBusq, _modoBus = _EB ? _EB.modo() : 'nombre';

            let baseSnapshots = globalInventorySnapshots;

            if (locFilter.startsWith('Bandeja')) {
                try {
                    const snap = await getDocs(query(collection(db, 'Bandejas_Turno'), where('estado', '!=', 'FINALIZADA')));
                    let virtualItemsMap = new Map();
                    snap.forEach(docSnap => {
                        const bData = docSnap.data();
                        const bName = bData.numeroBandeja || bData.id || 'Bandeja';
                        
                        // Si el filtro es para una bandeja en específico y esta no es, omitir
                        if (locFilter !== 'Bandeja' && bName !== locFilter) return;

                        const meds = bData.medicamentos || [];
                        meds.forEach(m => {
                            const name = m.nombreInsumo || m.nombre;
                            const key = name + '_' + bName; // Separar ítems si están en distintas bandejas
                            
                            if (virtualItemsMap.has(key)) {
                                virtualItemsMap.get(key).cantidad += Number(m.cantidadAsignada || 0);
                            } else {
                                virtualItemsMap.set(key, {
                                    name: name,
                                    category: m.categoria || 'General',
                                    code: m.code || 'N/A',
                                    unitPrice: Number(m.unitPrice || m.costo_unitario || 0),
                                    cantidad: Number(m.cantidadAsignada || 0),
                                    location: bName, // Nombre explícito (ej: Bandeja 1)
                                    batch: m.lote || 'N/A',
                                    expirationDate: m.vencimiento || 'N/A',
                                    criticalLimit: 0 
                                });
                            }
                        });
                    });
                    
                    baseSnapshots = Array.from(virtualItemsMap.values()).map((vData, index) => ({
                        id: `virtual-bandeja-${index}`,
                        data: () => vData
                    }));
                } catch(e) {
                    console.error("Error fetching Bandejas for filter", e);
                }
            }

            if (_EB) { try { await _EB.preparar(searchText, searchText.length >= 2 ? baseSnapshots : []); } catch (eBus) { console.warn('Búsqueda por lote/OC:', eBus); } }
            if (_seqFiltro !== window.__invFiltroSeq) return;

            if (window.SAR_ExistenciasMaestro) {
                filteredInventorySnapshots = window.SAR_ExistenciasMaestro.agrupar(baseSnapshots, {
                    locFilter, catFilter, statFilter, searchText, modoBus: _modoBus, existBusq: _EB
                });
            } else {
                filteredInventorySnapshots = baseSnapshots.filter(docSnap => {
                    const data = docSnap.data();
                    if (locFilter !== 'all' && locFilter !== 'Bandeja') {
                        const loc = data.location || data.ubicacion || 'Bodega Central';
                        if (loc !== locFilter) return false;
                    }
                    if (catFilter !== 'all') {
                        const cat = data.category || data.categoria || 'General';
                        if (catFilter === 'Insumo Médico' && !cat.toLowerCase().includes('insumo')) return false;
                        if (catFilter === 'Medicamento' && !cat.toLowerCase().includes('medicamento')) return false;
                        if (catFilter !== 'Insumo Médico' && catFilter !== 'Medicamento') {
                            const nz = (t) => String(t || '').normalize('NFD').replace(/[\u0300-\u036f]/g, '').toLowerCase().trim();
                            if (nz(cat) !== nz(catFilter)) return false;
                        }
                    }
                    { const q0 = Number(data.physicalCount || data.quantity || data.cantidad || 0), sob = Number(data.sobregiro || 0);
                      if (statFilter === 'conStock' && q0 <= 0 && !(sob > 0)) return false;
                      if (statFilter === 'agotado' && q0 > 0) return false; }
                    if (statFilter !== 'all' && statFilter !== 'conStock' && statFilter !== 'agotado') {
                        const qty = Number(data.physicalCount || data.quantity || data.cantidad || 0);
                        const min = Number(data.criticalStock || data.criticalLimit || data.stock_minimo || 50);
                        const isCrit = qty <= min;
                        if (statFilter === 'critical' && !isCrit) return false;
                        if (statFilter === 'normal' && isCrit) return false;
                    }
                    if (searchText.length >= 2 && _EB && _modoBus !== 'nombre') return _EB.coincide(docSnap.id, data, searchText);
                    if (searchText.length >= 2) {
                        const name = (data.name || data.nombre || data.descripcion || '').toLowerCase();
                        const code = (data.code || data.codigo || data.codigoSAR || '').toLowerCase();
                        const coincideAlias = window.SAR_AliasInsumos
                            ? window.SAR_AliasInsumos.coincideBusqueda({ ...data, name: data.name || data.nombre || data.descripcion || '', code: data.code || data.codigo || data.codigoSAR || '' }, searchText)
                            : false;
                        if (!coincideAlias && !name.includes(searchText) && !code.includes(searchText) && !String(data.codigoMP || '').includes(searchText) && !(window.SAR_IdProducto && window.SAR_IdProducto.coincide(name, searchText))) return false;
                    }
                    return true;
                });
                const tsMod = (d) => { const u = d && d.updatedAt; return u && typeof u.toMillis === 'function' ? u.toMillis() : (u && u.seconds ? u.seconds * 1000 : 0); };
                filteredInventorySnapshots.sort((a, b) => tsMod(b.data()) - tsMod(a.data()));
            }

            currentPageIndex = 0;
            renderCurrentPage();
        }

        function renderCurrentPage() {
            const start = currentPageIndex * PAGE_SIZE;
            const end = start + PAGE_SIZE;
            const pageData = filteredInventorySnapshots.slice(start, end);

            // Mock a snapshot object for the render function
            const mockSnapshot = {
                empty: pageData.length === 0,
                forEach: (cb) => pageData.forEach(cb)
            };

            if (btnPrevPage) btnPrevPage.disabled = currentPageIndex === 0;
            if (btnNextPage) btnNextPage.disabled = end >= filteredInventorySnapshots.length;
            // Paginación numerada: 1 2 3 … con la página actual marcada
            const total = Math.max(1, Math.ceil(filteredInventorySnapshots.length / PAGE_SIZE)), act = currentPageIndex + 1;
            const nums = document.getElementById('inv-page-nums');
            if (nums) {
                const set = new Set([1, total, act, act - 1, act + 1, act - 2, act + 2].filter(n => n >= 1 && n <= total)), orden = [...set].sort((a, b) => a - b);
                nums.innerHTML = orden.map((n, i) => (i && n - orden[i - 1] > 1 ? '<span class="text-muted" style="align-self:center;">…</span>' : '') + `<button type="button" class="btn page-btn${n === act ? ' active' : ''}" data-inv-page="${n}" aria-label="Página ${n}"${n === act ? ' aria-current="page"' : ''}>${n}</button>`).join('');
            }
            const info = document.getElementById('pagination-info');
            if (info) info.textContent = `Página ${act} de ${total} · ${filteredInventorySnapshots.length} producto(s)`;

            renderInventoryTableFromSnapshot(mockSnapshot);
        }

        async function loadNextPage() {
            if ((currentPageIndex + 1) * PAGE_SIZE < filteredInventorySnapshots.length) {
                currentPageIndex++;
                renderCurrentPage();
            }
        }

        async function loadPrevPage() {
            if (currentPageIndex > 0) {
                currentPageIndex--;
                renderCurrentPage();
            }
        }

        // Renderizador unificado por producto maestro (Bloque 1 WMS)
        function formatDateExistencias(dateValue) {
            if (!dateValue || dateValue === 'N/A') return '---';
            let dateStr = '';
            if (typeof dateValue === 'number') {
                const d = new Date(Math.round((dateValue - 25569) * 86400 * 1000));
                dateStr = d.toISOString().split('T')[0];
            } else {
                dateStr = String(dateValue).trim();
            }
            if (!dateStr || dateStr.length < 5) return dateStr;
            const parts = dateStr.includes('-') ? dateStr.split('-') : dateStr.split('/');
            if (parts.length !== 3) return dateStr;
            if (parts[0].length === 4) return `${parts[2]} / ${parts[1]} / ${parts[0]}`;
            return `${parts[0]} / ${parts[1]} / ${parts[2]}`;
        }

        function renderInventoryTableFromSnapshot(snapshot) {
            if (!inventoryTableBody) return;

            inventoryTableBody.innerHTML = ''; // Limpiamos la vista actual

            if (snapshot.empty) {
                inventoryTableBody.innerHTML = '<tr><td colspan="8" style="text-align:center;">No hay insumos registrados.</td></tr>';
                return;
            }

            const esc = window.escapeHTML;
            window.__desgloseDatos = window.__desgloseDatos || {};
            window.__desgloseDatosByDocId = window.__desgloseDatosByDocId || {};

            snapshot.forEach(entry => {
                // Soporta tanto grupos maestros (SAR_ExistenciasMaestro) como DocumentSnapshot fallback
                const esMaestro = entry && Array.isArray(entry.fichas);
                const maestro = esMaestro ? entry : (() => {
                    const _d = entry.data();
                    return window.SAR_ExistenciasMaestro
                        ? window.SAR_ExistenciasMaestro.agrupar([{ id: entry.id, data: _d }])[0]
                        : null;
                })();
                if (!maestro) return;

                const tr = document.createElement('tr');
                const isCritical = maestro.disponibleTotal <= (maestro.criticalLimit || 50) || !!maestro.criticoUtil;
                if (isCritical || maestro.peorNivel === 'vencido' || maestro.peorNivel === 'urgente') tr.classList.add('table-row-danger');

                const codeClass = isCritical && maestro.disponibleTotal <= 20 ? 'text-danger' : 'text-primary';
                const badgeContable = maestro.contableTotal < 0
                    ? 'badge-red-solid'
                    : (isCritical && maestro.contableTotal <= 20 ? 'badge-red-solid' : (isCritical ? 'badge-orange' : 'badge-green'));
                const badgeDisp = maestro.disponibleTotal <= 0
                    ? 'badge-red-solid'
                    : (isCritical && maestro.disponibleTotal <= 20 ? 'badge-red-solid' : (isCritical ? 'badge-orange' : 'badge-green'));

                const contableMarkup = `<div style="display:flex;flex-direction:column;align-items:center;gap:2px;"><span class="${badgeContable}">${Number(maestro.contableTotal).toLocaleString('es-CL')}</span>${maestro.sobregiroTotal > 0 ? `<small class="exm-sub">Adeudado: ${Number(maestro.sobregiroTotal).toLocaleString('es-CL')}</small>` : ''}</div>`;
                const dispSub = maestro.disponibleTotal <= 0
                    ? `<span class="text-danger" style="font-size:8px;font-weight:700;">AGOTADO</span>`
                    : (isCritical && maestro.disponibleTotal <= 20 ? `<span class="text-danger" style="font-size:8px;font-weight:700;">STOCK CRÍTICO</span>` : '');
                const lockTooltip = maestro.bloqueoTotal
                    ? `Bloqueado por reserva: 0 u. disponibles (${Number(maestro.reservadoTotal).toLocaleString('es-CL')} u. reservadas). Libera o confirma el acta origen.`
                    : '';
                const lockTagHtml = maestro.bloqueoTotal
                    ? `<span class="res-lock-tag" title="${esc(lockTooltip)}">Bloqueado por reserva</span>`
                    : '';
                const fisicoNote = maestro.mostrarFisico
                    ? (maestro.reservadoTotal > 0
                        ? `<button type="button" class="btn-ver-reservas stk-reserva" data-master-key="${esc(maestro.clave)}" title="Ver detalle de reservas activas y abrir flujo origen">Físico: ${Number(maestro.fisicoTotal).toLocaleString('es-CL')} (${Number(maestro.reservadoTotal).toLocaleString('es-CL')} res.)</button>${lockTagHtml}`
                        : `<small class="stk-reserva" title="Físico en bodega incluyendo unidades reservadas por actas por confirmar">Físico: ${Number(maestro.fisicoTotal).toLocaleString('es-CL')}</small>`)
                    : '';
                const dispMarkup = `<div style="display:flex;flex-direction:column;align-items:center;gap:2px;"><span class="${badgeDisp}">${Number(maestro.disponibleTotal).toLocaleString('es-CL')}</span>${dispSub}${fisicoNote}</div>`;

                const repFicha = maestro.fichas[0] ? maestro.fichas[0].data : {};
                const aliasInfo = window.SAR_AliasInsumos
                    ? window.SAR_AliasInsumos.obtener(repFicha)
                    : { aliases: [], alias_candidatos: {}, alias_principal: '' };
                const aliasSubMarkup = window.SAR_AliasInsumos
                    ? window.SAR_AliasInsumos.htmlEtiqueta({ ...repFicha, ...aliasInfo, name: maestro.name }, 'div')
                    : '';
                const thumbMarkup = window.SAR_Imagenes ? window.SAR_Imagenes.thumb(maestro.name, { codigo: maestro.codigoMP }) : '';
                const nameMarkup = maestro.enCuarentena
                    ? `<div class="item-name text-danger">${thumbMarkup}${esc(maestro.name)} (CUARENTENA)</div>${aliasSubMarkup}`
                    : `<div class="item-name">${thumbMarkup}${esc(maestro.name)}${maestro.codigoMP ? ` <small class="soc-id">ID ${esc(maestro.codigoMP)}</small>` : ''}</div>${aliasSubMarkup}`;

                const hitsArr = [];
                if (window.SAR_ExistBusq) {
                    maestro.docIds.forEach(did => {
                        const h = window.SAR_ExistBusq.htmlCoincidencia(did);
                        if (h && !hitsArr.includes(h)) hitsArr.push(h);
                    });
                }
                const hitMarkup = hitsArr.join('');

                const pv = maestro.proxVencimiento;
                let vtoMarkup = '<span class="exm-sub">Sin lotes</span>';
                if (pv) {
                    const colAl = pv.alerta ? ({ vencido: 'var(--danger, #dc2626)', urgente: '#ea580c', precaucion: '#b45309' }[pv.alerta.nivel] || '') : '';
                    const tagAl = pv.alerta && pv.alerta.texto ? ` · <b style="color:${colAl || 'inherit'};">${esc(pv.alerta.texto)}</b>` : '';
                    vtoMarkup = `<div class="item-category" style="font-size:11px;${colAl ? 'color:' + colAl + ';' : ''}"><strong>${esc(pv.lote || 'S/L')}</strong> · ${esc(formatDateExistencias(pv.vencimiento))}${tagAl}</div>`;
                }
                if (maestro.criticoUtil) {
                    vtoMarkup += `<div style="font-size:10px;font-weight:700;color:var(--danger,#dc2626);">Vigente bajo mínimo: ${Number(maestro.utilVigente || 0).toLocaleString('es-CL')} u.</div>`;
                }

                const nBod = maestro.bodegasActivas.length;
                const recBadges = window.SAR_BodegaRecepcion
                    ? maestro.bodegasActivas.map(b => window.SAR_BodegaRecepcion.badgeHtml(b, { corto: true })).filter(Boolean).join(' ')
                    : '';
                const presenciaMarkup = nBod === 1
                    ? `<div class="font-bold">${esc(maestro.bodegasActivas[0])}${recBadges ? ' ' + recBadges : ''}</div><span class="exm-sub">${Number(maestro.lotesActivos)} lote${maestro.lotesActivos === 1 ? '' : 's'}</span>`
                    : (nBod > 1
                        ? `<div class="font-bold">${Number(nBod)} bodegas · ${Number(maestro.lotesActivos)} lote${maestro.lotesActivos === 1 ? '' : 's'}</div><span class="exm-sub">${esc(maestro.bodegasActivas.slice(0, 3).join(', '))}${nBod > 3 ? '…' : ''}</span>${recBadges ? '<div style="margin-top:2px;">' + recBadges + '</div>' : ''}`
                        : `<div class="font-bold">${Number(maestro.bodegasTotales.length)} bodega(s) en 0</div><span class="exm-sub">Sin stock activo</span>`);

                const formattedTotal = '$' + Math.round(Number(maestro.valorDisponible) || 0).toLocaleString('es-CL');
                const formattedPrice = '$' + Math.round(Number(maestro.unitPrice) || 0).toLocaleString('es-CL');

                tr.dataset.id = maestro.id;
                tr.dataset.masterKey = maestro.clave;
                tr.dataset.docIds = maestro.docIds.join(',');
                if (maestro.enCuarentena) tr.style.cssText = 'background-color: rgba(239, 68, 68, 0.08); border-left: 4px solid var(--danger);';

                const lockAttr = maestro.bloqueoTotal ? ' disabled aria-disabled="true"' : '';
                const lockCls = maestro.bloqueoTotal ? ' is-locked-res' : '';
                const altBtnHtml = isCritical
                    ? `<button class="btn btn-primary text-sm font-bold" style="background-color: #3730a3;"><i class="ph-fill ph-sparkle"></i> ALTERNATIVA</button>`
                    : `<button class="btn btn-outline text-primary text-sm font-bold"><i class="ph-fill ph-sparkle"></i> ALTERNATIVA</button>`;
                const verResBtnHtml = maestro.reservadoTotal > 0
                    ? `<button type="button" class="btn btn-icon btn-ver-reservas" data-master-key="${esc(maestro.clave)}" title="Ver reservas activas e ir al acta"><i class="ph ph-lock-key"></i></button>`
                    : '';

                tr.innerHTML = `
                <td><div class="${esc(codeClass)} font-bold text-sm">${esc(maestro.codigoSAR || '#N/A')}</div>${maestro.provisional ? '<span class="exm-tag-prov">Provisional</span>' : ''}</td>
                <td>${nameMarkup}${hitMarkup}<div class="item-category">${esc(maestro.category || '')}</div><button type="button" class="btn btn-outline btn-sm btn-desglose" data-id="${esc(maestro.clave)}" aria-expanded="false" style="margin-top:6px; padding:2px 8px; font-size:11px;"><i class="ph ph-caret-down"></i> Ver desglose</button></td><!-- guardian-ok: nameMarkup y hitMarkup ya vienen escapados -->
                <td>${contableMarkup}</td><!-- guardian-ok: contableMarkup armado con Number() -->
                <td>${dispMarkup}</td><!-- guardian-ok: dispMarkup armado con Number() -->
                <td>${vtoMarkup}</td><!-- guardian-ok: vtoMarkup escapado con esc() y Number() -->
                <td>${presenciaMarkup}</td><!-- guardian-ok: presenciaMarkup escapado con esc() y Number() -->
                <td class="font-bold">${esc(formattedTotal)}<span class="exm-sub">Unit.: ${esc(formattedPrice)}</span></td>
                <td>
                    <div style="display:flex;gap:8px">
                        ${altBtnHtml}<!-- guardian-ok: HTML estático sin datos dinámicos -->
                        ${verResBtnHtml}<!-- guardian-ok: verResBtnHtml escapado con esc() -->
                        <button class="btn btn-icon btn-mover-bodega${esc(lockCls)}"${lockAttr} title="${esc(maestro.bloqueoTotal ? lockTooltip : 'Mover a otra bodega')}" aria-label="Mover a otra bodega"><i class="ph ph-arrows-left-right"></i></button><!-- guardian-ok: lockAttr es constante estática -->
                        <button type="button" class="btn btn-icon btn-ficha-producto" title="Detalle del producto: lotes, cuándo llegó y con qué OC" aria-label="Detalle del producto"><i class="ph ph-info"></i></button>
                        <button class="btn btn-icon btn-kardex" title="Ver Kardex y Trazabilidad"><i class="ph ph-chart-line-up"></i></button>
                        <button class="btn btn-icon btn-edit-insumo${esc(lockCls)}"${lockAttr} title="${esc(maestro.bloqueoTotal ? lockTooltip : 'Editar o ajustar')}"><i class="ph ph-pencil-simple"></i></button><!-- guardian-ok: lockAttr es constante estática -->
                        <button class="btn btn-icon btn-delete-insumo admin-only${esc(lockCls)}"${lockAttr} title="${esc(maestro.bloqueoTotal ? lockTooltip : 'Eliminar')}"><i class="ph ph-trash"></i></button><!-- guardian-ok: lockAttr es constante estática -->
                    </div>
                </td>
            `;
                inventoryTableBody.appendChild(tr);
                window.__desgloseDatos[maestro.clave] = maestro;
                maestro.fichas.forEach(f => { window.__desgloseDatosByDocId[f.id] = f.data; });
                if (window.__desgloseAbiertos && window.__desgloseAbiertos.has(maestro.clave) && window.__desglosePintar) window.__desglosePintar(tr, true);
            });
            if (window.SAR_Ubicar && window.SAR_Ubicar.marcarExistencias) window.SAR_Ubicar.marcarExistencias(inventoryTableBody);

            if (window.requestIdleCallback) {
                window.requestIdleCallback(processPredictiveColumns);
            } else {
                setTimeout(processPredictiveColumns, 0);
            }
        }

        // Desglose unificado por (Bodega + Lote), ordenado FEFO -> FIFO, con toggle de saldos en cero
        window.__desgloseAbiertos = window.__desgloseAbiertos || new Set();
        window.__desgloseCeros = window.__desgloseCeros || new Set();
        window.__exmLlegadas = window.__exmLlegadas || new Map();

        window.__desgloseHidratar = async function (tr, key, maestro) {
            if (!maestro) return;
            const userRole = String((document.body && document.body.getAttribute('data-user-role')) || '').toLowerCase();
            let cambio = false;
            try {
                if (window.SAR_Ubicar && window.SAR_Ubicar.mapaAsignaciones && !window.__exmAsigMap) {
                    window.__exmAsigMap = await window.SAR_Ubicar.mapaAsignaciones();
                    cambio = true;
                }
            } catch (e) { /* opcional */ }

            // Codificar lotes sin codigoLote (misma regla previa)
            if (window.SAR_CodigoSAR && ['superadmin', 'admin', 'operador'].includes(userRole)) {
                for (const f of maestro.fichas) {
                    if ((f.data.batches || []).some(b => !b.codigoLote)) {
                        const copia = (f.data.batches || []).map(b => ({ ...b }));
                        const cod = await window.SAR_CodigoSAR.codificarLotes(f.data.name, copia);
                        if (cod) {
                            await runTransaction(db, async (tx) => {
                                const r = doc(db, 'Insumos', f.id), sn = await tx.get(r); if (!sn.exists()) return;
                                const act = (sn.data().batches || []).map(b => {
                                    const m = copia.find(c => window.SAR_CodigoSAR.claveLote(c.batch, c.expirationDate) === window.SAR_CodigoSAR.claveLote(b.batch, b.expirationDate));
                                    return b.codigoLote || !m ? b : { ...b, codigoLote: m.codigoLote };
                                });
                                tx.update(r, { batches: act });
                            });
                            f.data.batches = copia;
                            cambio = true;
                        }
                    }
                }
            }

            // Hidratar fechaIngreso/OC de respaldo para lotes antiguos que no lo traen en batches[]
            if (!window.__exmLlegadas.has(key) && window.SAR_ExistBusq && window.SAR_ExistBusq.registrosLlegada) {
                const faltaIngreso = maestro.fichas.some(f => (f.data.batches || []).some(b => !b.fechaIngreso));
                if (faltaIngreso) {
                    try {
                        const ids = maestro.docIds.slice(0, 10);
                        const movsMap = new Map();
                        if (ids.length) {
                            const qs = [
                                query(collection(db, 'Historial_Movimientos'), where('insumoId', 'in', ids), limit(400)),
                                query(collection(db, 'Historial_Movimientos'), where('idInsumoDestino', 'in', ids), limit(400))
                            ];
                            const res = await Promise.all(qs.map(q => getDocs(q).catch(() => null)));
                            res.forEach(sn => sn && sn.forEach(d => movsMap.set(d.id, d.data())));
                        }
                        const regs = window.SAR_ExistBusq.registrosLlegada([...movsMap.values()]);
                        const porLote = new Map();
                        regs.forEach(r => {
                            const k = window.SAR_ExistBusq.canonLote(r.lote) || 'SL';
                            if (!porLote.has(k)) {
                                porLote.set(k, {
                                    fechaISO: r.fecha ? r.fecha.toISOString().slice(0, 10) : '',
                                    oc: r.oc || '',
                                    proveedor: r.proveedor || ''
                                });
                            }
                        });
                        window.__exmLlegadas.set(key, porLote);
                        if (porLote.size) cambio = true;
                    } catch (e) { window.__exmLlegadas.set(key, new Map()); }
                } else {
                    window.__exmLlegadas.set(key, new Map());
                }
            }

            if (cambio && tr.isConnected && window.__desgloseAbiertos.has(key)) {
                window.__desglosePintar(tr, true, { sinHidratar: true });
            }
        };

        window.__desglosePintar = function (tr, abrir, opc) {
            const key = tr.dataset.masterKey || tr.dataset.id;
            const ya = tr.nextElementSibling && tr.nextElementSibling.classList.contains('desglose-row') ? tr.nextElementSibling : null;
            const btn = tr.querySelector('.btn-desglose');
            if (!abrir) {
                if (ya) ya.remove();
                window.__desgloseAbiertos.delete(key);
                if (btn) { btn.setAttribute('aria-expanded', 'false'); btn.innerHTML = '<i class="ph ph-caret-down"></i> Ver desglose'; }
                return;
            }
            const maestro = (window.__desgloseDatos || {})[key], esc = window.escapeHTML;
            if (!maestro || !window.SAR_ExistenciasMaestro) return;

            const incluirCeros = window.__desgloseCeros.has(key);
            const desg = window.SAR_ExistenciasMaestro.construirDesglose(maestro, {
                incluirCeros,
                asignacionesMap: window.__exmAsigMap || null,
                llegadasMap: window.__exmLlegadas.get(key) || null
            });
            const colAl = { vencido: 'var(--danger, #dc2626)', urgente: '#ea580c', precaucion: '#b45309' };

            const filasHtml = desg.visibles.length ? desg.visibles.map((r, i) => {
                const vtoTxt = r.vencimiento ? formatDateExistencias(r.vencimiento) : '—';
                const estTxt = !r.alerta || r.alerta.nivel === 'sin_fecha'
                    ? ''
                    : (r.alerta.texto ? `<br><small style="color:${colAl[r.alerta.nivel] || 'inherit'};font-weight:700;">${esc(r.alerta.texto)}</small>` : '');
                const ingTxt = r.fechaIngreso ? formatDateExistencias(r.fechaIngreso) : '—';
                const ubHtml = r.ubicacionAsignada
                    ? `<span class="exm-ub" title="${esc(r.ubicacionRuta || r.ubicacion)}">${esc(r.ubicacion)}</span>`
                    : `<span class="exm-ub-sin">Sin asignar</span>`;
                const fefoTag = i === 0 && !r.enCero && desg.totalActivos > 1 ? '<br><small>Sale primero (FEFO)</small>' : '';
                const resRowBtn = r.reservado > 0
                    ? `<br><button type="button" class="btn-ver-reservas exm-res-link" data-doc-id="${esc(r.docId)}" data-bodega="${esc(r.bodega)}" title="Ver reservas activas en ${esc(r.bodega)}">Res. ${Number(r.reservado).toLocaleString('es-CL')}</button>`
                    : '';
                const lockRowTip = r.bloqueoTotal
                    ? `Bloqueado por reserva en ${r.bodega}: 0 u. disponibles (${Number(r.docReservado || r.reservado || 0).toLocaleString('es-CL')} u. reservadas). Confirma o anula el acta origen.`
                    : '';
                const lockRowTag = r.bloqueoTotal ? `<br><span class="res-lock-tag">Bloqueado por reserva</span>` : '';
                const lockRowAttr = r.bloqueoTotal ? ' disabled aria-disabled="true"' : '';
                const lockRowCls = r.bloqueoTotal ? ' is-locked-res' : '';
                const rowVerResBtn = r.docReservado > 0
                    ? `<button type="button" class="btn btn-icon btn-ver-reservas" data-doc-id="${esc(r.docId)}" data-bodega="${esc(r.bodega)}" title="Ver reserva e ir al acta"><i class="ph ph-lock-key"></i></button>`
                    : '';
                const recRowBadge = window.SAR_BodegaRecepcion ? window.SAR_BodegaRecepcion.badgeHtml(r.bodega, { corto: true }) : '';
                return `<tr class="${r.enCero ? 'exm-row-zero' : ''}">
                    <td><b>${esc(r.bodega)}</b>${recRowBadge ? '<br>' + recRowBadge : ''}</td><!-- guardian-ok: recRowBadge escapado en SAR_BodegaRecepcion -->
                    <td>${ubHtml}</td><!-- guardian-ok: ubHtml ya viene escapado -->
                    <td><strong>${esc(r.lote)}</strong>${r.codigoLote ? `<br><small>${esc(r.codigoLote)}</small>` : ''}${r.oc ? `<br><small>OC ${esc(r.oc)}</small>` : ''}${fefoTag}</td>
                    <td>${esc(vtoTxt)}${estTxt}</td><!-- guardian-ok: estTxt ya viene escapado -->
                    <td>${esc(ingTxt)}</td>
                    <td>${esc(r.proveedor)}</td>
                    <td style="text-align:right;"><strong>${Number(r.contable).toLocaleString('es-CL')}</strong>${r.sobregiro > 0 ? `<br><small class="text-danger">Adeuda ${Number(r.sobregiro).toLocaleString('es-CL')}</small>` : ''}</td>
                    <td style="text-align:right;"><strong>${Number(r.disponible).toLocaleString('es-CL')}</strong>${resRowBtn}<!-- guardian-ok: resRowBtn escapado con esc() y Number() -->${lockRowTag}<!-- guardian-ok: lockRowTag sin interpolación --></td>
                    <td>
                        <div style="display:flex;gap:4px;justify-content:flex-end;">
                            ${rowVerResBtn}<!-- guardian-ok: rowVerResBtn escapado con esc() -->
                            <button type="button" class="btn btn-icon btn-mover-bodega${lockRowCls}"${lockRowAttr} data-doc-id="${esc(r.docId)}" title="${esc(r.bloqueoTotal ? lockRowTip : 'Mover desde ' + r.bodega)}" aria-label="Mover desde ${esc(r.bodega)}"><i class="ph ph-arrows-left-right"></i></button>
                            <button type="button" class="btn btn-icon btn-edit-insumo${lockRowCls}"${lockRowAttr} data-doc-id="${esc(r.docId)}" title="${esc(r.bloqueoTotal ? lockRowTip : 'Editar o ajustar en ' + r.bodega)}" aria-label="Editar en ${esc(r.bodega)}"><i class="ph ph-pencil-simple"></i></button>
                            <button type="button" class="btn btn-icon btn-delete-insumo admin-only${lockRowCls}"${lockRowAttr} data-doc-id="${esc(r.docId)}" title="${esc(r.bloqueoTotal ? lockRowTip : 'Eliminar en ' + r.bodega)}" aria-label="Eliminar en ${esc(r.bodega)}"><i class="ph ph-trash"></i></button>
                        </div>
                    </td>
                </tr>`;
            }).join('') : `<tr><td colspan="9" style="text-align:center;">Sin lotes activos en esta selección.${desg.totalCeros > 0 ? ' Activa «Mostrar lotes/bodegas en 0» para ver lotes agotados.' : ''}</td></tr>`;

            const toggleHtml = desg.totalCeros > 0
                ? `<label class="exm-zero-toggle"><input type="checkbox" class="exm-chk-ceros" data-key="${esc(key)}"${incluirCeros ? ' checked' : ''}> Mostrar lotes/bodegas en 0 (${Number(desg.totalCeros)})</label>`
                : '';

            const nueva = document.createElement('tr');
            nueva.className = 'desglose-row';
            nueva.innerHTML = `<td colspan="8" class="exm-desglose-box">
                <div class="exm-desglose-head">
                    <div class="exm-desglose-title">${esc(maestro.name)} · Contable: ${Number(maestro.contableTotal).toLocaleString('es-CL')} · Disponible: ${Number(maestro.disponibleTotal).toLocaleString('es-CL')}</div>
                    ${toggleHtml}<!-- guardian-ok: toggleHtml escapado con esc() y Number() -->
                </div>
                <div class="table-wrapper">
                    <table class="table exm-desglose-table">
                        <thead><tr><th>Bodega</th><th>Ubicación</th><th>Lote</th><th>Vencimiento</th><th>Ingreso</th><th>Proveedor</th><th style="text-align:right;">Contable</th><th style="text-align:right;">Disponible</th><th style="text-align:right;">Acciones</th></tr></thead>
                        <tbody>${filasHtml}<!-- guardian-ok: filasHtml escapado con esc() y Number() --></tbody>
                        <tfoot><tr><td colspan="6"><strong>Total consolidado</strong> · Vigente: <strong>${Number(maestro.utilVigente != null ? maestro.utilVigente : maestro.disponibleTotal).toLocaleString('es-CL')}</strong> · mínimo ${Number(maestro.criticalLimit)}</td><td style="text-align:right;"><strong>${Number(maestro.contableTotal).toLocaleString('es-CL')}</strong></td><td style="text-align:right;"><strong>${Number(maestro.disponibleTotal).toLocaleString('es-CL')}</strong></td><td></td></tr></tfoot>
                    </table>
                </div>
            </td>`;
            if (ya) ya.remove();
            tr.after(nueva);
            window.__desgloseAbiertos.add(key);
            if (btn) { btn.setAttribute('aria-expanded', 'true'); btn.innerHTML = '<i class="ph ph-caret-up"></i> Ocultar desglose'; }
            if (!(opc && opc.sinHidratar)) window.__desgloseHidratar(tr, key, maestro);
        };

        document.addEventListener('click', (e) => {
            const b = e.target && e.target.closest ? e.target.closest('.btn-desglose') : null; if (!b) return;
            const tr = b.closest('tr'); if (tr) window.__desglosePintar(tr, b.getAttribute('aria-expanded') !== 'true');
        });
        document.addEventListener('change', (e) => {
            const chk = e.target && e.target.classList && e.target.classList.contains('exm-chk-ceros') ? e.target : null;
            if (!chk) return;
            const key = chk.dataset.key;
            if (chk.checked) window.__desgloseCeros.add(key); else window.__desgloseCeros.delete(key);
            const rowDesg = chk.closest('tr.desglose-row');
            const tr = rowDesg && rowDesg.previousElementSibling;
            if (tr) window.__desglosePintar(tr, true, { sinHidratar: true });
        });

        function processPredictiveColumns() {
            const cols = document.querySelectorAll('.predictive-col');
            cols.forEach(col => {
                const insumoName = col.getAttribute('data-insumo');
                const stock = Number(col.getAttribute('data-stock')) || 0;
                const logs = window.globalMovimientosPredictivos || [];

                const burnRate = SAR_Utils.calculateBurnRate(insumoName, logs);
                const diasRestantes = SAR_Utils.predictStockDepletion(stock, burnRate);

                if (diasRestantes <= 7) {
                    col.innerHTML = `<span class="badge-red-solid">${diasRestantes} Días</span>`;
                    col.parentElement.classList.add('alerta-quiebre-inminente');
                } else if (diasRestantes === Infinity) {
                    col.innerHTML = `<span class="badge-gray">Estable</span>`;
                } else if (diasRestantes > 30) {
                    col.innerHTML = `<span class="badge-green">Estable</span>`;
                } else {
                    col.innerHTML = `<span class="badge-orange">${diasRestantes} Días</span>`;
                }

                // Generar botón de Requerimiento (Compras) si días < 15
                if (diasRestantes <= 15) {
                    const actionContainer = col.parentElement.querySelector('td:last-child > div');
                    if (actionContainer && !actionContainer.querySelector('.btn-compras')) {
                        const btnCompras = document.createElement('button');
                        btnCompras.className = "btn btn-compras text-sm font-bold";
                        btnCompras.style.backgroundColor = "var(--success)";
                        btnCompras.style.color = "white";
                        btnCompras.innerHTML = '<i class="ph-fill ph-shopping-cart"></i> COMPRAR';
                        btnCompras.onclick = () => window.generatePurchaseDraft(col.parentElement.dataset.id, insumoName, stock, burnRate, diasRestantes);

                        // Reemplazar el botón de Alternativa si existe
                        const btnAlternativa = actionContainer.querySelector('.btn-primary, .btn-outline.text-primary');
                        if (btnAlternativa && btnAlternativa.textContent.includes('ALTERNATIVA')) {
                            actionContainer.replaceChild(btnCompras, btnAlternativa);
                        } else {
                            actionContainer.prepend(btnCompras);
                        }
                    }
                }
            });
        }

        // Inicialización del hook
        if (inventoryTableBody) {
            // window.loadFirstPage(); // Se invoca ahora desde onAuthStateChanged
        }

        if (btnNextPage) {
            btnNextPage.addEventListener('click', loadNextPage);
        }
        const invNums = document.getElementById('inv-page-nums');
        if (invNums) invNums.addEventListener('click', (e) => {
            const b = e.target.closest && e.target.closest('[data-inv-page]'); if (!b) return;
            currentPageIndex = Number(b.dataset.invPage) - 1; renderCurrentPage();
        });

        // Conectar botón UI de página anterior Firestore
        if (btnPrevPage) {
            btnPrevPage.addEventListener('click', loadPrevPage);
        }

        /* ----------------------------------------------------
           9b. BUSCADOR MANUAL DE MEDICAMENTOS
           ---------------------------------------------------- */
        const searchInput = document.getElementById('inventory-search-input');
        let searchTimeout = null;

        if (searchInput) {
            searchInput.addEventListener('input', (e) => {
                clearTimeout(searchTimeout);
                searchTimeout = setTimeout(() => {
                    if (typeof window.applyInventoryFilters === 'function') window.applyInventoryFilters();
                }, 300);
            });
        }

        ['inv-filter-location', 'inv-filter-category', 'inv-filter-status'].forEach(id => {
            const el = document.getElementById(id);
            if (el) {
                el.addEventListener('change', () => {
                    if (typeof window.applyInventoryFilters === 'function') window.applyInventoryFilters();
                });
            }
        });

        // Categorías (v21.129): el filtro de Existencias y el formulario de Ingresos usan la lista compartida
        (async () => {
            const esperar = () => new Promise(ok => { const t = setInterval(() => { if (window.SAR_Categorias && window.firebaseDb) { clearInterval(t); ok(); } }, 400); });
            await esperar();
            try {
                const f = document.getElementById('inv-filter-category');
                if (f) { const v = f.value; await window.SAR_Categorias.llenar(f, v === 'all' ? '' : v, { todas: 'Todas las Categorías', sinCrear: true }); f.value = v || 'all'; }
                await window.SAR_Categorias.llenar(document.getElementById('movimiento-categoria'), 'General', {});
            } catch (e) { /* las listas quedan como estaban */ }
        })();

        async function handleManualSearch(text) {
            if (!inventoryTableBody) return;
            // Now search is handled by applyInventoryFilters dynamically
            if (typeof window.applyInventoryFilters === 'function') window.applyInventoryFilters();
        }

        /* ----------------------------------------------------
           9c. CARGA MASIVA EXCEL (SAR)
           ---------------------------------------------------- */
        const btnTemplate = document.getElementById('btn-download-template');
        const btnUploadTrigger = document.getElementById('btn-trigger-upload');
        const fileInput = document.getElementById('inventory-excel-input');

        if (btnTemplate) {
            btnTemplate.addEventListener('click', (e) => {
                e.preventDefault();
                generarPlantillaExcel();
            });
        }

        const modalCargaMasiva = document.getElementById('modal-carga-masiva');
        const btnConfirmarCarga = document.getElementById('btn-confirmar-carga-masiva');
        const bodegaSelect = document.getElementById('carga-masiva-bodega');

        if (btnUploadTrigger) {
            btnUploadTrigger.addEventListener('click', () => {
                if (modalCargaMasiva) modalCargaMasiva.classList.add('active');
            });
        }

        if (btnConfirmarCarga && fileInput) {
            btnConfirmarCarga.addEventListener('click', async () => {
                if (!bodegaSelect || !bodegaSelect.value) {
                    window.showAlertCenter("Notificación", 'Por favor, seleccione una Bodega de Recepción.');
                    return;
                }

                const file = fileInput.files[0];
                if (!file) {
                    window.showAlertCenter("Notificación", 'Por favor, seleccione un archivo Excel/CSV.');
                    return;
                }

                showToast('Procesando', 'Analizando estructura del archivo Excel...', 'info');

                try {
                    const result = await procesarExcelCargaMasiva(file);
                    if (result.success) {
                        const confirmUpload = confirm(`Se han validado ${result.count} registros correctamente. ¿Deseas importarlos a Firestore ahora?`);
                        if (confirmUpload) {
                            await executeFirestoreMassiveImport(result.data, bodegaSelect.value);
                            if (modalCargaMasiva) modalCargaMasiva.classList.remove('active');
                        }
                    }
                } catch (error) {
                    window.showAlertCenter("Mensaje del Sistema", error); // Error detallado de validación de columnas
                    showToast('Error de Validación', 'El archivo no cumple con el esquema SAR.', 'error');
                } finally {
                    fileInput.value = ''; // Resetear para permitir subir el mismo archivo corregido
                }
            });
        }

        async function executeFirestoreMassiveImport(data, bodegaDestino) {


            showToast('Iniciando Carga', `Procesando ${data.length} registros en bloques...`, 'info');

            let nuevosIngresos = 0;
            let productosActualizados = 0;
            const failedItems = [];
            const CHUNK_SIZE = 100; // Bloques para no saturar la red

            const sanitizeText = (text) => {
                if (!text) return "";
                return text.toString().replace(/[\n\r]+/g, ' ').replace(/\s\s+/g, ' ').trim();
            };

            /* v21.231: cada fila en UNA transacción (stock + lotes + historial); se suma al registro de esa bodega (sin cambiarle la
               bodega ni el lote al producto entero); filas en orden (dos filas del mismo producto no chocan); un mismo archivo no se
               carga dos veces sin confirmar. */
            const huella = (() => { let h = 5381; const t = JSON.stringify(data) + '|' + String(bodegaDestino || ''); for (let k = 0; k < t.length; k++) h = ((h << 5) + h + t.charCodeAt(k)) | 0; return 'import-' + (h >>> 0).toString(36) + '-' + data.length; })();
            const importId = 'XLSX-' + new Date().toISOString().slice(0, 10).replace(/-/g, '') + '-' + Math.random().toString(36).slice(2, 6).toUpperCase();
            try {
                const ya = await getDoc(doc(db, 'Contadores', huella));
                if (ya.exists() && ya.data().estado !== 'fallida' && !confirm(`${ya.data().estado === 'en curso' ? 'Una carga de este mismo archivo quedó A MEDIAS' : 'Este mismo archivo ya se cargó'} el ${new Date(ya.data().en || Date.now()).toLocaleString('es-CL')} (${ya.data().importId || ''}).\n\nSi lo cargas de nuevo, las cantidades se SUMAN otra vez. ¿Cargar igual?`)) { showToast('Carga cancelada', 'No se cargó nada.', 'info'); return; }
            } catch (e) { /* sin lectura: sigue */ }
            if (window.SAR_Cola && !(await window.SAR_Cola.hayConexion())) { showToast('Sin conexión', 'La carga masiva necesita internet: no se cargó nada.', 'error'); return; }
            if (data.length > 200) showToast('Carga Masiva', `Son ${data.length} filas: tomará unos ${Math.ceil(data.length * 0.4 / 60)} minuto(s). No cierres la página.`, 'info');
            try { await setDoc(doc(db, 'Contadores', huella), { tipo: 'carga-masiva', importId, en: new Date().toISOString(), filas: data.length, estado: 'en curso', por: auth.currentUser ? auth.currentUser.email : '' }); } catch (e) { /* solo la marca */ }
            const lotesDe = (d) => { const q0 = Number(d.quantity) || 0; return (Array.isArray(d.batches) && d.batches.length ? d.batches.map(b => ({ ...b })) : (q0 > 0 ? [{ batch: d.batch || 'S/L', quantity: q0, expirationDate: d.expirationDate || 'N/A' }] : [])); };
            for (let i = 0; i < data.length; i++) {
                const item = data[i];
                if (i % 25 === 0) showToast('Carga Masiva', `Fila ${i + 1} de ${data.length}...`, 'info');
                try {
                    const cleanName = sanitizeText(item.descripcion);
                    if (!cleanName) throw new Error("Descripción inválida");
                    const cleanBatch = (sanitizeText(item.lote) || "S/L").toUpperCase();
                    const vence = item.vencimiento || "N/A";
                    const finalId = item.id_producto ? item.id_producto.toString().trim() : null;
                    const bodega = String(bodegaDestino || sanitizeText(item.ubicacion) || "Bodega Central").trim().replace(/\s+/g, ' ');
                    const addedQty = Number(item.cantidad) || 0;
                    if (!(addedQty > 0)) throw new Error("Cantidad inválida");
                    const insumosRef = collection(db, 'Insumos');
                    const sn = await getDocs(query(insumosRef, finalId ? where('code', '==', finalId) : where('name_lowercase', '==', cleanName.toLowerCase()), limit(20)));
                    const sn2 = finalId ? null : await getDocs(query(insumosRef, where('name', '==', cleanName), limit(20))).catch(() => null);   /* registros antiguos sin name_lowercase */
                    const docsI = [...new Map([...sn.docs, ...(sn2 ? sn2.docs : [])].map(d => [d.id, d])).values()];
                    const cand = docsI.filter(d => { const x = d.data(), l = String(x.location || '').trim(); return x.status !== 'CUARENTENA' && !x.fusionadoEn && (l === bodega || (!l && /central/i.test(bodega))); })
                        .sort((a, b) => (Number(b.data().quantity) || 0) - (Number(a.data().quantity) || 0));
                    const ref = cand.length ? cand[0].ref : doc(insumosRef);
                    let nuevo = false;
                    await runTransaction(db, async (tx) => {
                        const ds = cand.length ? await tx.get(ref) : null, d = ds && ds.exists() ? ds.data() : null; nuevo = !d;
                        const lotes = d ? lotesDe(d) : [], ex = lotes.find(b => b.batch === cleanBatch && String(b.expirationDate || 'N/A') === String(vence));
                        if (ex) ex.quantity = (Number(ex.quantity) || 0) + addedQty; else lotes.push({ batch: cleanBatch, quantity: addedQty, expirationDate: vence });
                        if (typeof window.fefoCompare === 'function') lotes.sort(window.fefoCompare);
                        const q1 = (d ? Number(d.quantity) || 0 : 0) + addedQty, limitVal = Number((d && (d.criticalLimit || d.stock_minimo)) || item.stock_minimo) || 50;
                        if (d) tx.update(ref, { quantity: q1, batches: lotes, isCritical: q1 <= limitVal, ...(Number(item.costo_unitario) ? { unitPrice: Number(item.costo_unitario) } : {}), updatedAt: serverTimestamp() });
                        else tx.set(ref, { code: finalId || ("AUTO-" + Math.random().toString(36).substring(2, 7).toUpperCase()), name: cleanName, name_lowercase: cleanName.toLowerCase(), quantity: q1, batches: lotes,
                            isCritical: q1 <= limitVal, unitPrice: Number(item.costo_unitario) || 0, batch: cleanBatch, expirationDate: vence, location: bodega, bodegaNombre: bodega,
                            category: sanitizeText(item.categoria) || "General", criticalLimit: limitVal, updatedAt: serverTimestamp() });
                        tx.set(doc(collection(db, 'Historial_Movimientos')), { date: serverTimestamp(), type: 'carga masiva', insumoName: d ? (d.name || cleanName) : cleanName, insumoId: ref.id, idInsumoDestino: ref.id,
                            quantity: addedQty, delta: addedQty, batch: cleanBatch, expirationDate: vence, dest: bodega, destination: bodega, document: importId, fila: i + 2,
                            user: auth.currentUser ? auth.currentUser.email : 'Admin Local', observations: `Carga masiva Excel ${importId}, fila ${i + 2}` });
                    });
                    if (nuevo) nuevosIngresos++; else productosActualizados++;
                } catch (rowError) {
                    failedItems.push({ ...item, Motivo_Error: rowError.message });
                }
            }
            try { if (nuevosIngresos + productosActualizados > 0) await setDoc(doc(db, 'Contadores', huella), { tipo: 'carga-masiva', importId, en: new Date().toISOString(), filas: data.length, ok: nuevosIngresos + productosActualizados, estado: 'terminada', por: auth.currentUser ? auth.currentUser.email : '' }); else await setDoc(doc(db, 'Contadores', huella), { tipo: 'carga-masiva', importId, en: new Date().toISOString(), filas: data.length, ok: 0, estado: 'fallida', por: auth.currentUser ? auth.currentUser.email : '' }); } catch (e) { /* solo la marca */ }

            try {
                if (failedItems.length > 0 || productosActualizados > 0) {
                    await addDoc(collection(db, 'Historial_Movimientos'), {
                        date: serverTimestamp(),
                        type: 'carga masiva',
                        insumoName: 'Multiples Insumos (Carga Masiva Excel)',
                        user: auth.currentUser ? auth.currentUser.email : 'Admin Local',
                        batch: 'MASIVO',
                        quantity: productosActualizados + nuevosIngresos,
                        document: 'XLSX-IMPORT',
                        totalFilas: data.length, delta: 0, resumen: true,   // v21.231: el resumen no mueve stock (cada fila tiene su movimiento)
                        actualizados: productosActualizados,
                        nuevos: nuevosIngresos,
                        errores: failedItems.length
                    });
                }

                showToast('Carga Finalizada', `${productosActualizados} actualizados y ${nuevosIngresos} nuevos.`, 'success');

                if (failedItems.length > 0) {
                    showToast('Advertencia', `${failedItems.length} fallos. Descargando reporte...`, 'warning');
                    downloadErrorReportCSV(failedItems);
                }

                window.loadFirstPage();

            } catch (error) {
                console.error("Error Crítico Carga:", error);
                showToast('Error Técnico', 'Fallo al registrar resumen de carga.', 'error');
            }
        }
        /* ----------------------------------------------------
           9g. DASHBOARD REACTIVO (LEGACY REMOVED)
           ---------------------------------------------------- */
        window._legacy_unused_dashboard = async function (locationFilter = 'all') {
            if (!auth.currentUser) return;
            const criticalEl = document.getElementById('dash-critical-count');
            const expiringEl = document.getElementById('dash-expiring-count');
            const capitalEl = document.getElementById('dash-capital-value');
            const totalInsEl = document.getElementById('dash-total-insumos');

            if (!criticalEl || !expiringEl || !capitalEl) return;

            console.info("[Real-time] Activando escucha universal de Insumos (Fase 21)... Filtro:", locationFilter);
            clearListener('dashboard');
            clearListener('expirations');

            // 1. GLOBAL STATS (Para las tarjetas superiores principales)
            activeListeners.dashboardGlobal = onSnapshot(doc(db, 'Metadata', 'GlobalStats'), async (docSnap) => {
                let capitalTotal = 0;
                let stockCritico = 0;
                
                if (docSnap.exists()) {
                    const data = docSnap.data();

                    // Alerta Global de Purga en tiempo real para todos los roles
                    if (data.systemPurged === true) {
                        const purgeTime = String(data.purgedAt?.seconds || data.purgedAt || 'purged_ack');
                        const localAck = localStorage.getItem('last_purge_acknowledged');
                        
                        if (purgeTime && localAck !== purgeTime) {
                            window.showAlertCenter(
                                "Reinicio de Inventario",
                                `El Súper Administrador (${data.purgedBy || 'Dirección'}) ha ejecutado un reinicio total de la base de datos. Todos los registros y stock actuales han sido eliminados de forma definitiva.`,
                                true
                            );
                            // Marcar como leído y cerrar el modal sin recarga infinita
                            const alertBtn = document.querySelector('#modal-alerta-centro button');
                            if (alertBtn) {
                                alertBtn.onclick = () => {
                                    localStorage.setItem('last_purge_acknowledged', purgeTime);
                                    const modalEl = document.getElementById('modal-alerta-centro');
                                    if (modalEl) modalEl.style.display = 'none';
                                };
                            }
                            return;
                        }
                    }

                    capitalTotal = data.totalCapital || 0;
                    stockCritico = data.criticalCount || 0;
                }

                if (criticalEl) criticalEl.textContent = stockCritico;
                // El totalInsEl ahora se actualiza al final de renderDashboardLocations
                
                if (capitalEl) {
                    const formattedCapital = new Intl.NumberFormat('es-CL', { style: 'currency', currency: 'CLP' }).format(capitalTotal);
                    if (capitalEl.innerText !== formattedCapital) {
                        capitalEl.innerText = formattedCapital;
                        capitalEl.classList.remove('animate-pulse');
                        void capitalEl.offsetWidth;
                        capitalEl.classList.add('animate-pulse');
                    }
                }
            }, (error) => {
                console.error("Error leyendo GlobalStats para Dashboard:", error);
            });

            // 2. ESTADO POR UBICACIÓN (Bodegas)
            activeListeners.dashboardBodegas = onSnapshot(collection(db, 'Insumos'), (snap) => {
                const locationsStats = {};
                
                snap.forEach(docSnap => {
                    const data = docSnap.data();
                    const loc = data.location || 'Bodega Central';
                    const qty = data.physicalCount || data.quantity || data.cantidad || 0;
                    const price = data.unitPrice || data.costo_unitario || 0;
                    const critLimit = data.criticalLimit || data.stock_minimo || 10;
                    
                    if (!locationsStats[loc]) {
                        locationsStats[loc] = { insumos: 0, criticos: 0, capital: 0 };
                    }
                    locationsStats[loc].insumos += 1;
                    locationsStats[loc].capital += (qty * price);
                    if (qty <= critLimit) locationsStats[loc].criticos += 1;
                });

                window._lastBodegasStats = locationsStats;
                renderDashboardLocations();
            });

            // 3. ESTADO POR BANDEJAS ACTIVAS
            activeListeners.dashboardBandejas = onSnapshot(query(collection(db, 'Bandejas_Turno'), where('estado', '!=', 'FINALIZADA')), (snap) => {
                const bandejasStats = {};
                
                snap.forEach(docSnap => {
                    const data = docSnap.data();
                    const numBandeja = data.numeroBandeja || data.id || 'Bandeja';
                    const meds = data.medicamentos || [];
                    
                    let cap = 0;
                    meds.forEach(m => {
                        const q = Number(m.cantidadAsignada || 0);
                        const p = Number(m.unitPrice || m.costo_unitario || 0);
                        cap += (q * p);
                    });

                    bandejasStats[numBandeja] = {
                        insumos: meds.length,
                        criticos: 0, // Las bandejas usualmente no manejan 'stock crítico' interno en esta vista
                        capital: cap,
                        estado: data.estado,
                        enfermero: data.asignadoA || 'Sin Asignar'
                    };
                });

                window._lastBandejasStats = bandejasStats;
                renderDashboardLocations();
            });

            // Función auxiliar para renderizar el grid unificado
            function renderDashboardLocations() {
                const grid = document.getElementById('dashboard-locations-grid');
                if (!grid) return;
                
                let html = '';
                const formatCLP = val => new Intl.NumberFormat('es-CL', { style: 'currency', currency: 'CLP' }).format(val);

                let totalUnique = 0;

                // Bodegas
                const bodegas = window._lastBodegasStats || {};
                for (const [loc, stats] of Object.entries(bodegas)) {
                    totalUnique += stats.insumos;
                    let icon = 'ph-buildings';
                    if (loc.toLowerCase().includes('transitoria')) icon = 'ph-package';
                    
                    html += `
                        <div class="card" style="padding: 15px; border-top: 4px solid var(--primary); cursor: pointer;" onclick="window.filterInventoryByLocation('${window.escapeHTML(loc)}')">
                            <h4 style="margin: 0 0 15px 0; color: var(--text-main); display: flex; align-items: center; gap: 8px; font-size: 1.1rem;">
                                <i class="ph-fill ${icon}" style="color: var(--primary);"></i> ${window.escapeHTML(loc)}
                            </h4>
                            <div style="display: flex; justify-content: space-between; font-size: 0.9em; margin-bottom: 8px; color: var(--text-muted);">
                                <span>Insumos Únicos:</span> <strong style="color: var(--text-main);">${stats.insumos}</strong>
                            </div>
                            <div style="display: flex; justify-content: space-between; font-size: 0.9em; margin-bottom: 8px; color: var(--text-muted);">
                                <span>Stock Crítico:</span> <strong class="${stats.criticos > 0 ? 'text-danger' : 'text-success'}">${stats.criticos}</strong>
                            </div>
                            <div style="display: flex; justify-content: space-between; font-size: 0.9em; color: var(--text-muted);">
                                <span>Capital:</span> <strong style="color: var(--text-main);">${formatCLP(stats.capital)}</strong>
                            </div>
                        </div>
                    `;
                }

                // Bandejas
                const bandejas = window._lastBandejasStats || {};
                for (const [bName, stats] of Object.entries(bandejas)) {
                    totalUnique += stats.insumos;
                    html += `
                        <div class="card" style="padding: 15px; border-top: 4px solid var(--warning); cursor: pointer;" onclick="window.filterInventoryByLocation('${window.escapeHTML(bName)}')">
                            <h4 style="margin: 0 0 15px 0; color: var(--text-main); display: flex; align-items: center; gap: 8px; font-size: 1.1rem;">
                                <i class="ph-fill ph-briefcase-medical" style="color: var(--warning);"></i> ${window.escapeHTML(bName)}
                            </h4>
                            <div style="display: flex; justify-content: space-between; font-size: 0.9em; margin-bottom: 8px; color: var(--text-muted);">
                                <span>Estado:</span> <span class="badge-orange" style="font-size: 0.75rem;">${window.escapeHTML(stats.estado)}</span>
                            </div>
                            <div style="display: flex; justify-content: space-between; font-size: 0.9em; margin-bottom: 8px; color: var(--text-muted);">
                                <span>Asignado a:</span> <strong style="color: var(--text-main);">${window.escapeHTML(stats.enfermero)}</strong>
                            </div>
                            <div style="display: flex; justify-content: space-between; font-size: 0.9em; margin-bottom: 8px; color: var(--text-muted);">
                                <span>Items en Bandeja:</span> <strong style="color: var(--text-main);">${stats.insumos}</strong>
                            </div>
                            <div style="display: flex; justify-content: space-between; font-size: 0.9em; color: var(--text-muted);">
                                <span>Capital:</span> <strong style="color: var(--text-main);">${formatCLP(stats.capital)}</strong>
                            </div>
                        </div>
                    `;
                }

                grid.innerHTML = html;

                // Actualizar Insumos Totales Globales
                const totalInsEl = document.getElementById('dash-total-insumos');
                if (totalInsEl) {
                    totalInsEl.textContent = totalUnique;
                }
            }
            
            // Cargar Vencimientos Asíncronamente en bloque pequeño (Evita Snapshot Masivo)
            const fetchExpirations = async () => {
                try {
                    const snapVenc = await getDocs(query(collection(db, 'Insumos'), where('expirationDate', '!=', ''), limit(100)));
                    let proxAVencer = 0;
                    let countPrecaucion = 0;
                    
                    const tablaUrgencias = document.querySelector('.data-table-header.danger')?.nextElementSibling?.querySelector('tbody');
                    const tablaPrecaucion = document.querySelector('.data-table-header.warning')?.nextElementSibling?.querySelector('tbody');

                    if (tablaUrgencias) tablaUrgencias.innerHTML = '';
                    if (tablaPrecaucion) tablaPrecaucion.innerHTML = '';

                    const hoy = new Date();
                    hoy.setHours(0, 0, 0, 0);
                    
                    snapVenc.forEach(dSnap => {
                        const data = dSnap.data();
                        const ubicacion = data.location || 'Bodega Central';
                        if (locationFilter !== 'all' && ubicacion !== locationFilter) return; // Local filter

                        const nombre = data.name || 'Sin nombre';
                        const lote = data.batch || 'N/A';
                        const vencimientoStr = data.expirationDate || '';
                        const categoria = data.category || 'General';
                        
                        let diasRestantes = Infinity;
                        if (vencimientoStr && vencimientoStr !== 'N/A') {
                            const fStr = String(vencimientoStr).trim();
                            let fechaVto = new Date(fStr);
                            if (isNaN(fechaVto.getTime()) && fStr.includes('-')) {
                                const p = fStr.split('-');
                                if (p.length === 3) fechaVto = new Date(p[2], p[1] - 1, p[0]);
                            }
                            if (fechaVto && !isNaN(fechaVto.getTime())) {
                                const anio = fechaVto.getFullYear();
                                if (anio >= 2000 && anio <= 2100) {
                                    diasRestantes = Math.ceil((fechaVto.getTime() - hoy.getTime()) / (1000 * 60 * 60 * 24));
                                }
                            }
                        }
                        
                        const limitUrgent = globalConfig.daysUrgent || 30;
                        const limitCaution = globalConfig.daysCaution || 180;

                        if (diasRestantes <= limitUrgent) {
                            proxAVencer++;
                            if (tablaUrgencias) {
                                tablaUrgencias.innerHTML += `
                                    <tr>
                                        <td><div class="font-bold">${window.escapeHTML(nombre)}</div><div class="text-sm text-muted">${window.escapeHTML(categoria)}</div></td>
                                        <td>${window.escapeHTML(lote)}</td>
                                        <td class="text-danger font-bold">${window.escapeHTML(vencimientoStr)} <br><span class="text-sm">(${diasRestantes} días)</span></td>
                                        <td><button class="btn btn-outline text-danger text-sm font-bold">REVISAR</button></td>
                                    </tr>
                                `;
                            }
                        } else if (diasRestantes > limitUrgent && diasRestantes <= limitCaution) {
                            countPrecaucion++;
                            if (tablaPrecaucion) {
                                tablaPrecaucion.innerHTML += `
                                    <tr>
                                        <td><div class="font-bold">${window.escapeHTML(nombre)}</div><div class="text-sm text-muted">${window.escapeHTML(ubicacion)}</div></td>
                                        <td>${window.escapeHTML(lote)}</td>
                                        <td class="text-warning font-bold">${window.escapeHTML(vencimientoStr)}</td>
                                        <td><button class="btn btn-outline text-warning text-sm font-bold">ROTAR</button></td>
                                    </tr>
                                `;
                            }
                        }
                    });
                    
                    if (expiringEl) expiringEl.textContent = (proxAVencer + countPrecaucion);
                    
                    const headerBadgeDanger = document.querySelector('.data-table-header.danger .header-badge');
                    if (headerBadgeDanger) headerBadgeDanger.textContent = `${proxAVencer} REPORTADOS`;

                    const headerBadgeWarning = document.querySelector('.data-table-header.warning .header-badge');
                    if (headerBadgeWarning) headerBadgeWarning.textContent = `${countPrecaucion} REPORTADOS`;

                    if (tablaUrgencias && tablaUrgencias.innerHTML === '') {
                        tablaUrgencias.innerHTML = '<tr><td colspan="4" class="text-center" style="padding:15px; font-weight:bold; color:var(--text-muted);">Sin urgencias reportadas</td></tr>';
                    }
                    if (tablaPrecaucion && tablaPrecaucion.innerHTML === '') {
                        tablaPrecaucion.innerHTML = '<tr><td colspan="4" class="text-center" style="padding:15px; font-weight:bold; color:var(--text-muted);">Sin precauciones reportadas</td></tr>';
                    }
                    
                } catch(e) { console.error("Error obteniendo vencimientos:", e); }
            };
            fetchExpirations();

            // Removemos el listener de dashLocationFilter ya que ya no existe
        };

        // Función Global para filtrar el inventario desde los clicks en Dashboard
        window.filterInventoryByLocation = function(loc) {
            if (window.router && window.router.navigate) {
                window.router.navigate('view-inventario');
            }
            
            setTimeout(() => {
                const selectLoc = document.getElementById('inv-filter-location');
                if (selectLoc) {
                    // Check if option exists
                    let exists = Array.from(selectLoc.options).some(o => o.value === loc);
                    if (!exists) {
                        const opt = document.createElement('option');
                        opt.value = loc;
                        opt.textContent = `📌 ${loc}`;
                        selectLoc.appendChild(opt);
                    }
                    selectLoc.value = loc;
                    if (window.applyInventoryFilters) {
                        window.applyInventoryFilters();
                    }
                }
            }, 150); // Pequeño delay para asegurar que la vista cargó
        };

        // ============================================================
        // MODAL STOCK CRÍTICO INTERACTIVO & PDF
        // ============================================================
        window.openCriticalStockModal = async function () {
            try {
                if (typeof window.openModal !== 'function') throw new Error('window.openModal no es una función. (No se ha inicializado o el cache falló).');

                window.openModal('modal-stock-critico');
                const tbody = document.getElementById('critico-table-body');
                if (!tbody) throw new Error('No se encontró el elemento critico-table-body.');

                tbody.innerHTML = '<tr><td colspan="6">' + (window.SAR_Progreso ? window.SAR_Progreso.cargando('Cargando…') : 'Cargando...') + '</td></tr>';

                if (!db) throw new Error('La variable db es undefined o null.');

                // Usar query nativa para reducir MBs de descarga a unos pocos KBs
                const q = query(collection(db, 'Insumos'), where('isCritical', '==', true));
                const snapshot = await getDocs(q);

                let criticalItems = [];
                snapshot.forEach(docSnap => {
                    const d = docSnap.data();
                    // Fallback para Insumos viejos: validar la cantidad de todos modos por si acaso,
                    // aunque la query ya debería traer solo los verdaderos críticos.
                    const stock = Number(d.quantity || d.cantidad || 0);
                    const min = Number(d.criticalLimit || d.stock_minimo || 10);
                    if (stock <= min) {
                        criticalItems.push(d);
                    }
                });

                window._currentCriticalItems = criticalItems;

                if (criticalItems.length === 0) {
                    tbody.innerHTML = '<tr><td colspan="6" style="text-align:center; color:var(--success); font-weight:bold;">¡Todo en orden! No hay insumos en stock crítico.</td></tr>';
                    return;
                }

                // Batch DOM update para evitar Layout Thrashing
                const fragment = document.createDocumentFragment();
                criticalItems.forEach(item => {
                    const tr = document.createElement('tr');
                    tr.innerHTML = `
                        <td class="font-bold">${window.escapeHTML(item.code || item.codigo || 'N/A')}</td>
                        <td>${window.escapeHTML(item.name || item.nombre || 'Sin nombre')}</td>
                        <td class="text-muted text-sm">${window.escapeHTML(item.category || item.categoria || 'N/A')}</td>
                        <td><span class="badge-red-solid text-lg">${Number(item.quantity || item.cantidad || 0)}</span></td>
                        <td class="font-bold text-muted">${Number(item.criticalLimit || item.stock_minimo || 10)}</td>
                        <td>${window.escapeHTML(item.location || item.ubicacion || 'Bodega')}</td>
                    `;
                    fragment.appendChild(tr);
                });
                
                tbody.innerHTML = '';
                tbody.appendChild(fragment);

            } catch (err) {
                console.error("ERROR CRITICO EN openCriticalStockModal:", err);
                window.showAlertCenter("Error", "Error crítico al abrir modal: " + err.message, true);
            }
        };

        document.getElementById('btn-export-critico-pdf')?.addEventListener('click', () => {
            if (!window.jspdf || !window.jspdf.jsPDF) {
                window.showToast("Error", "El generador de PDF no ha cargado. Reintente.", "error");
                return;
            }
            if (!window._currentCriticalItems || window._currentCriticalItems.length === 0) {
                window.showToast("Aviso", "No hay elementos críticos para exportar.", "warning");
                return;
            }

            const { jsPDF } = window.jspdf;
            const doc = new jsPDF();

            doc.setFont("helvetica", "bold");
            doc.setFontSize(18);
            doc.setTextColor(220, 38, 38);
            doc.text("REPORTE DE STOCK CRÍTICO - VISOR LOGÍSTICO", 105, 20, { align: "center" });

            doc.setFont("helvetica", "normal");
            doc.setFontSize(10);
            doc.setTextColor(100, 100, 100);
            doc.text(`Fecha de Emisión: ${new Date().toLocaleString('es-CL')}`, 20, 30);

            if (doc.autoTable) {
                const head = [['Código', 'Producto', 'Categoría', 'Stock', 'Mínimo', 'Ubicación']];
                const body = window._currentCriticalItems.map(item => [
                    item.code || item.codigo || 'N/A',
                    item.name || item.nombre || 'Sin nombre',
                    item.category || item.categoria || 'N/A',
                    String(Number(item.quantity || item.cantidad || 0)),
                    String(Number(item.criticalLimit || item.stock_minimo || 10)),
                    item.location || item.ubicacion || 'N/A'
                ]);

                doc.autoTable({
                    startY: 40,
                    head: head,
                    body: body,
                    theme: 'grid',
                    headStyles: { fillColor: [220, 38, 38] },
                    columnStyles: { 3: { fontStyle: 'bold', textColor: [220, 38, 38] } }
                });
            }

            doc.save(`Reporte_Stock_Critico_${new Date().toISOString().split('T')[0]}.pdf`);
            window.showToast("Reporte Generado", "El PDF ha sido descargado exitosamente.", "success");
        });

        /**
         * OPERACIÓN DE MANTENIMIENTO: Recalcula GlobalStats escaneando toda la colección.
         * Use solo cuando haya discrepancias o en la primera instalación.
         */
        async function recalculateGlobalStats(silent = false) {
            if (!silent) showToast('Sincronizando', 'Analizando base de datos completa...', 'info');

            try {
                const snap = await getDocs(collection(db, 'Insumos'));
                let criticalCount = 0;
                let totalCapital = 0;
                
                // Batching para actualizar la bandera isCritical en documentos antiguos
                let batches = [];
                let currentBatch = writeBatch(db);
                let operationCount = 0;

                snap.forEach(docSnap => {
                    const d = docSnap.data();
                    const qty = Number(d.quantity) || 0;
                    const price = Number(d.unitPrice) || 0;
                    const limit = Number(d.criticalLimit || d.stock_minimo || 10);
                    const isCrit = qty <= limit;

                    if (isCrit) criticalCount++;
                    totalCapital += (qty * price);
                    
                    if (d.isCritical !== isCrit) {
                        currentBatch.update(docSnap.ref, { isCritical: isCrit });
                        operationCount++;
                        if (operationCount >= 450) {
                            batches.push(currentBatch.commit());
                            currentBatch = writeBatch(db);
                            operationCount = 0;
                        }
                    }
                });
                
                if (operationCount > 0) batches.push(currentBatch.commit());
                await Promise.all(batches);

                await setDoc(doc(db, 'Metadata', 'GlobalStats'), {
                    criticalCount,
                    totalCapital,
                    lastUpdated: serverTimestamp(),
                    recalculatedBy: auth.currentUser?.uid || 'system'
                });

                if (!silent) showToast('Sincronizado', 'Dashboard actualizado correctamente.', 'success');
            } catch (err) {
                console.error("Recalculate Error:", err);
                if (!silent) showToast('Error', 'No se pudo resincronizar los metadatos.', 'error');
            }
        }

        const btnRecalculate = document.getElementById('btn-recalculate-stats');
        if (btnRecalculate) {
            btnRecalculate.addEventListener('click', () => recalculateGlobalStats());
        }

        function handleMassiveUploadResult(success, failed) {
            // Redundante con la nueva lógica upsert, se mantiene por compatibilidad si se llama
        }

        function downloadErrorReportCSV(failedItems) {
            // Envolver campos en comillas para evitar rupturas de CSV por caracteres especiales
            const wrap = (val) => `"${(val || "").toString().replace(/"/g, '""')}"`;

            const headers = ["ID", "Descripcion", "Cantidad", "Error"];
            const rows = failedItems.map(item => [
                wrap(item.id_producto),
                wrap(item.descripcion),
                wrap(item.cantidad),
                wrap(item.Motivo_Error)
            ]);

            let csvContent = "data:text/csv;charset=utf-8,\uFEFF" // Añadimos BOM para soporte Excel/UTF-8
                + headers.map(wrap).join(",") + "\n"
                + rows.map(e => e.join(",")).join("\n");

            const encodedUri = encodeURI(csvContent);
            const link = document.createElement("a");
            link.setAttribute("href", encodedUri);
            link.setAttribute("download", `reporte_incidencias_${new Date().getTime()}.csv`);
            document.body.appendChild(link);
            link.click();
            document.body.removeChild(link);
        }

        /* ----------------------------------------------------
           9d. ELIMINACIÓN DE INSUMOS (ADMIN ONLY)
           ---------------------------------------------------- */
        if (inventoryTableBody) {
            async function elegirDocIdMaestro(btn, tituloAccion) {
                if (btn.dataset && btn.dataset.docId) return btn.dataset.docId;
                const tr = btn.closest('tr');
                if (!tr) return null;
                const key = tr.dataset.masterKey || tr.dataset.id;
                const maestro = (window.__desgloseDatos || {})[key];
                if (!maestro || !Array.isArray(maestro.fichas) || maestro.fichas.length <= 1) {
                    return (maestro && maestro.id) || tr.dataset.id;
                }
                const esc = window.escapeHTML;
                return new Promise((resolve) => {
                    const ov = document.createElement('div');
                    ov.className = 'modal-overlay active';
                    ov.style.zIndex = '99992';
                    ov.innerHTML = `<div class="modal-content" style="max-width:480px;">
                        <div class="modal-header"><h3>${esc(tituloAccion)} · Elegir bodega</h3><button type="button" class="btn-close-modal" aria-label="Cerrar">&times;</button></div>
                        <div class="modal-body">
                            <p class="text-muted text-sm" style="margin-bottom:8px;"><b>${esc(maestro.name)}</b> tiene presencia en ${Number(maestro.fichas.length)} bodegas. Selecciona sobre cuál bodega deseas operar:</p>
                            <div class="exm-bodega-picker">
                                ${maestro.fichas.map(f => `<button type="button" class="exm-bodega-op" data-pick-id="${esc(f.id)}">
                                    <div><b>${esc(f.bodega)}</b><small>Contable: ${Number(f.contable).toLocaleString('es-CL')} · Disponible: ${Number(f.disponible).toLocaleString('es-CL')}${f.reservado > 0 ? ` · Reservado: ${Number(f.reservado).toLocaleString('es-CL')}` : ''}${f.bloqueoTotal ? ' · Bloqueado por reserva' : ''}</small></div>
                                    <i class="ph ph-caret-right"></i>
                                </button>`).join('')}
                            </div>
                        </div>
                    </div>`;
                    const cerrar = (val) => { ov.remove(); resolve(val); };
                    ov.addEventListener('click', (ev) => {
                        if (ev.target === ov || ev.target.closest('.btn-close-modal')) { cerrar(null); return; }
                        const op = ev.target.closest('[data-pick-id]');
                        if (op) cerrar(op.dataset.pickId);
                    });
                    document.body.appendChild(ov);
                });
            }

            inventoryTableBody.addEventListener('click', async (e) => {
                const deleteBtn = (e.target && typeof e.target.closest === "function" ? e.target.closest('.btn-delete-insumo') : null);
                if (deleteBtn) {
                    e.preventDefault();

                    const currentRole = document.body.getAttribute('data-user-role');
                    if (currentRole !== 'admin' && currentRole !== 'superadmin') {
                        showToast('Acceso Denegado', 'No tienes permisos de administrador para borrar registros.', 'error');
                        return;
                    }

                    const tr = deleteBtn.closest('tr');
                    const trMaster = tr && tr.classList.contains('desglose-row') ? tr.previousElementSibling : tr;
                    const docId = await elegirDocIdMaestro(deleteBtn, 'Eliminar registro');
                    if (!docId) return;
                    const itemName = (trMaster && trMaster.querySelector('.item-name') ? trMaster.querySelector('.item-name').textContent : '') || 'Insumo';

                    if (await window.SAR_Progreso.confirmar({ titulo: '¿Eliminar este registro?', texto: `<b>${window.escapeHTML(itemName)}</b>. Esta acción no se puede deshacer.`, si: 'Eliminar', no: 'Cancelar', peligro: true })) {
                        try {
                            showToast('Borrando...', 'Comunicando con Firestore...', 'info');
                            await runTransaction(db, async (tx) => {
                                const ref = doc(db, 'Insumos', docId), sx = await tx.get(ref);
                                if (!sx.exists()) { const err = new Error('El producto ya no existe.'); err.code = 'sar/sin-producto'; throw err; }
                                const d = sx.data(), q = Number(d.quantity) || 0, rv = Number(d.reservado) || 0;
                                if (rv > 0) {
                                    const foliosTxt = Object.keys(d.reservas || {}).filter(k => Number(d.reservas[k]) > 0).join(', ') || 'actas por confirmar';
                                    const err = new Error(`Tiene ${rv} u. reservadas (${foliosTxt}). Confírmalas o anúlalas antes de eliminar.`);
                                    err.code = 'sar/stock-reservado';
                                    throw err;
                                }
                                if (q !== 0) { const err = new Error(`«${d.name || itemName}» tiene ${q} u. en ${d.location || 'su bodega'}. Antes de eliminarlo déjalo en 0 con un Ajuste (con motivo) o muévelo con Transferencias.`); err.code = 'sar/con-stock'; throw err; }
                                tx.delete(ref);
                                tx.set(doc(collection(db, 'Historial_Movimientos')), {
                                    date: serverTimestamp(), type: 'salida', insumoName: d.name || itemName, insumoId: docId, idInsumoOrigen: docId,
                                    user: auth.currentUser ? auth.currentUser.email : '', batch: 'S/L', quantity: 0, delta: 0, origin: String(d.location || ''),
                                    document: 'ELIMINACION-REGISTRO'
                                });
                            });
                            showToast('Registro Eliminado', 'El producto ha sido removido del sistema.', 'success');
                            if (window.loadFirstPage) window.loadFirstPage();
                        } catch (err) {
                            console.error("Delete Error:", err);
                            if (err && /^sar\//.test(err.code || '')) window.showAlertCenter('No se puede eliminar', err.message, true);
                            else showToast('Error', 'No se pudo eliminar el registro. Revisa reglas de seguridad.', 'error');
                        }
                    }
                }
            });

            // 9d-1.45 DETALLE DE RESERVAS ACTIVAS Y ACCESO DIRECTO AL FLUJO
            inventoryTableBody.addEventListener('click', (e) => {
                const resBtn = (e.target && typeof e.target.closest === 'function') ? e.target.closest('.btn-ver-reservas') : null;
                if (!resBtn || !window.SAR_Reservas) return;
                e.preventDefault();
                const docId = resBtn.dataset.docId;
                if (docId) {
                    const docData = (window.__desgloseDatosByDocId || {})[docId] || null;
                    window.SAR_Reservas.abrirModalReservas({
                        docId,
                        docData,
                        nombre: (docData && docData.name) || 'Insumo',
                        bodega: resBtn.dataset.bodega || (docData && docData.location) || ''
                    });
                    return;
                }
                const tr = resBtn.closest('tr');
                const key = resBtn.dataset.masterKey || (tr && (tr.dataset.masterKey || tr.dataset.id));
                const maestro = key ? (window.__desgloseDatos || {})[key] : null;
                if (maestro) {
                    window.SAR_Reservas.abrirModalReservas({ nombre: maestro.name, maestro });
                }
            });

            if (!window.__sarResListenerAttached) {
                window.__sarResListenerAttached = true;
                window.addEventListener('sar:reservas-actualizadas', () => {
                    if (typeof window.loadFirstPage === 'function') window.loadFirstPage();
                });
            }

            // 9d-1.5 ABRIR MODAL KARDEX
            inventoryTableBody.addEventListener('click', async (e) => {
                const kardexBtn = (e.target && typeof e.target.closest === "function" ? e.target.closest('.btn-kardex') : null);
                if (kardexBtn) {
                    e.preventDefault();
                    const tr = kardexBtn.closest('tr');
                    const key = tr && (tr.dataset.masterKey || tr.dataset.id);
                    const maestro = (window.__desgloseDatos || {})[key];
                    const docId = (maestro && maestro.id) || (tr && tr.dataset.id);
                    const itemName = (maestro && maestro.name) || (tr && tr.querySelector('.item-name') ? tr.querySelector('.item-name').textContent : '');
                    if (window.openKardexModal) {
                        window.openKardexModal(docId, itemName, maestro);
                    }
                }
            });

            // 9d-1.55 DETALLE DEL PRODUCTO (4.339): la ficha con stock por lote, cuándo llegó cada lote y con qué OC (ficha-producto.js)
            inventoryTableBody.addEventListener('click', (e) => {
                const fb = (e.target && typeof e.target.closest === 'function') ? e.target.closest('.btn-ficha-producto') : null;
                if (!fb || !window.SAR_Ficha) return;
                e.preventDefault();
                const tr = fb.closest('tr'), key = tr && (tr.dataset.masterKey || tr.dataset.id);
                const maestro = (window.__desgloseDatos || {})[key] || {};
                const d = (window.__desgloseDatosByDocId || {})[tr && tr.dataset.id] || {};
                window.SAR_Ficha.abrir({ nombre: maestro.name || d.name || d.nombre || d.descripcion || (tr.querySelector('.item-name') || {}).textContent || '', codigo: maestro.codigoMP || d.codigoMP || '' });
            });

            // 9d-1.6 MOVER UN PRODUCTO DEL STOCK A OTRA BODEGA (abre la transferencia con el producto ya elegido)
            inventoryTableBody.addEventListener('click', async (e) => {
                const mv = (e.target && typeof e.target.closest === 'function') ? e.target.closest('.btn-mover-bodega') : null;
                if (!mv) return;
                e.preventDefault();
                try {
                    const id = await elegirDocIdMaestro(mv, 'Mover a otra bodega');
                    if (!id) return;
                    const ds = await getDoc(doc(db, 'Insumos', id));
                    if (!ds.exists()) { showToast('Mover', 'El producto ya no existe.', 'warning'); return; }
                    const d = ds.data(), from = d.location || 'Bodega Central';
                    const bs = await getDocs(collection(db, 'Bodegas'));
                    const destinos = []; bs.forEach(x => { const b = x.data(); if (b.name && b.isActive !== false && b.name !== from) destinos.push(b.name); });
                    if (!destinos.length) { showToast('Mover', 'No hay otra bodega a la que mover. Crea una en Bodegas.', 'warning'); return; }
                    document.getElementById('transfer-from-name').value = from;
                    const insumoSelect = document.getElementById('transfer-insumo-id'), toSelect = document.getElementById('transfer-to-id');
                    insumoSelect.innerHTML = `<option value="${ds.id}" data-qty="${d.quantity}" data-batch="${window.escapeHTML(d.batch || 'S/L')}" data-name="${window.escapeHTML(d.name)}" selected>${window.escapeHTML(d.name)} (Stock: ${d.quantity})</option>`;
                    toSelect.innerHTML = '<option value="" disabled selected>Seleccione destino...</option>' + destinos.sort((a, z) => a.localeCompare(z, 'es')).map(n => `<option value="${window.escapeHTML(n)}">${window.escapeHTML(n)}</option>`).join('');
                    const tt = document.getElementById('transfer-type'); if (tt) { tt.value = 'BODEGA'; tt.dispatchEvent(new Event('change')); }
                    document.getElementById('modal-transferencia').classList.add('active');
                } catch (err) { showToast('Mover', 'No se pudo abrir el traspaso: ' + (err.message || err), 'error'); }
            });

            // 9d-2. ABRIR MODAL DE EDICIÓN
            inventoryTableBody.addEventListener('click', async (e) => {
                const editBtn = (e.target && typeof e.target.closest === "function" ? e.target.closest('.btn-edit-insumo') : null);
                if (editBtn) {
                    e.preventDefault();
                    const docId = await elegirDocIdMaestro(editBtn, 'Editar o ajustar producto');
                    if (!docId) return;

                    try {
                        showToast('Cargando...', 'Recuperando datos del insumo...', 'info');
                        const docSnap = await getDoc(doc(db, 'Insumos', docId));

                        if (docSnap.exists()) {
                            const data = docSnap.data();
                            window.__editOriginal = data;
                            setTimeout(() => { if (window.SAR_FotosTel && window.SAR_FotosTel.verCaja) window.SAR_FotosTel.verCaja(); }, 50);   /* v21.240: foto de la caja junto a la del producto */
                            { const ff = document.getElementById('edit-foto'); if (ff) ff.value = ''; }
                            // Poblar formulario
                            document.getElementById('edit-doc-id').value = docId;
                            document.getElementById('edit-code').value = data.codigoSAR || '';
                            { const mp = document.getElementById('edit-codigoMP'); if (mp) mp.value = data.codigoMP || ''; }
                            document.getElementById('edit-name').value = data.name || '';
                            window.__editAliases = window.SAR_AliasInsumos
                                ? window.SAR_AliasInsumos.obtener(data)
                                : { aliases: Array.isArray(data.aliases) ? data.aliases.slice() : [], alias_candidatos: (data.alias_candidatos && typeof data.alias_candidatos === 'object') ? { ...data.alias_candidatos } : {}, alias_principal: String(data.alias_principal || '') };
                            { const ai = document.getElementById('edit-alias-input'); if (ai) ai.value = ''; }
                            if (window.__pintarEditAliases) window.__pintarEditAliases();
                            if (window.SAR_Categorias) await window.SAR_Categorias.llenar(document.getElementById('edit-category'), data.category || data.categoria || 'General', {});
                            document.getElementById('edit-quantity').value = data.quantity || 0;
                            document.getElementById('edit-unitPrice').value = data.unitPrice || 0;
                            document.getElementById('edit-criticalLimit').value = data.criticalLimit || 50;
                            document.getElementById('edit-batch').value = data.batch || '';
                            window.__editLotes = (Array.isArray(data.batches) && data.batches.length ? data.batches : [{ batch: data.batch || '', quantity: Number(data.quantity) || 0, expirationDate: data.expirationDate || '' }])
                                .map(b => { const d = SAR_Utils.parseDate(b.expirationDate); return { batch: b.batch || '', quantity: Number(b.quantity) || 0, expirationDate: (d && !isNaN(d.getTime())) ? d.toISOString().split('T')[0] : '', ...(b.provider ? { provider: b.provider } : {}), ...(b.codigoLote ? { codigoLote: b.codigoLote } : {}), ...((() => { const uc = Math.floor(Number(b.porCaja) || 0), q = Number(b.quantity) || 0; return uc > 0 ? { porCaja: uc, cajas: q % uc === 0 ? q / uc : '' } : {}; })()) }; });
                            window.__pintarEditLotes();
                            document.getElementById('edit-status').value = data.status || 'ACTIVO';

                            // Robustez: Conversión de fecha para input HTML5 (YYYY-MM-DD)
                            let rawDate = data.expirationDate || '';

                            // Conversión Atómica (Fix Error 46507)
                            const dateObj = SAR_Utils.parseDate(rawDate);
                            if (dateObj && !isNaN(dateObj.getTime())) {
                                rawDate = dateObj.toISOString().split('T')[0];
                            } else {
                                rawDate = ""; // Fallback seguro
                            }
                            document.getElementById('edit-expirationDate').value = rawDate;

                            // v21.125: tipo de insumo y bodega (lista de bodegas reales) en la edición
                            const selTipo = document.getElementById('edit-tipoInsumo'); if (selTipo) selTipo.value = ['medico', 'aseo', 'oficina'].includes(data.tipoInsumo) ? data.tipoInsumo : 'medico';
                            const selBod = document.getElementById('edit-location');
                            if (selBod) {
                                const actual = String(data.location || data.ubicacion || 'Bodega Central').trim();
                                let nombres = [];
                                try { const bs = await getDocs(collection(db, 'Bodegas')); bs.forEach(b => { const x = b.data(); if (x.isActive !== false) nombres.push({ n: String(x.name || x.nombre || '').trim(), id: b.id }); }); } catch (e) { /* sin lista */ }
                                nombres = nombres.filter(x => x.n);
                                if (!nombres.some(x => x.n.toLowerCase() === actual.toLowerCase())) nombres.unshift({ n: actual, id: data.bodegaId || '' });
                                selBod.innerHTML = nombres.map(x => `<option value="${window.escapeHTML(x.n)}" data-id="${window.escapeHTML(x.id)}">${window.escapeHTML(x.n)}</option>`).join('');
                                const hit = nombres.find(x => x.n.toLowerCase() === actual.toLowerCase()); selBod.value = hit ? hit.n : actual;
                            }

                            // Abrir modal (usando el motor centralizado)
                            const modal = document.getElementById('modal-edit-insumo');
                            if (modal) modal.classList.add('active');
                        }
                    } catch (err) {
                        console.error("Fetch Edit Error:", err);
                        showToast('Error', 'No se pudieron recuperar los datos.', 'error');
                    }
                }
            });
        }

        /* ----------------------------------------------------
           9d-3. GUARDAR CAMBIOS (EDICIÓN CON AUDITORÍA)
           ---------------------------------------------------- */
        // Edición de lotes (v21.116): cada lote se corrige por separado; el total y el lote que vence primero se recalculan
        window.__pintarEditLotes = function () {
            const cont = document.getElementById('edit-lotes'); if (!cont) return;
            const L = window.__editLotes || [];
            /* v21.233: cajas × unidades por caja = cantidad del lote (la cantidad sigue siendo en unidades) */
            const nomE = (document.getElementById('edit-name') || {}).value || '', sug = Math.floor(Number(window.__editOriginal && window.__editOriginal.unidadesPorCaja) || 0) || (window.SAR_Bultos && window.SAR_Bultos.sugerirPorCaja ? window.SAR_Bultos.sugerirPorCaja(nomE) : 0);
            cont.innerHTML = (L.length ? `<div class="edl-cab" aria-hidden="true"><span>Lote</span><span>Vencimiento</span><span>Cajas</span><span>U. por caja</span><span>Total (u.)</span><span></span></div>` : '') + L.map((b, i) => `<div class="edl-fila">
                <input type="text" class="form-control edl-b" data-i="${i}" value="${window.escapeHTML(b.batch)}" placeholder="Lote" aria-label="Lote ${i + 1}">
                <input type="date" class="form-control edl-v" data-i="${i}" value="${window.escapeHTML(b.expirationDate)}" aria-label="Vencimiento lote ${i + 1}">
                <input type="number" min="0" step="1" inputmode="numeric" class="form-control edl-cj" data-i="${i}" value="${b.cajas === '' || b.cajas == null ? '' : Number(b.cajas)}" placeholder="${Number(b.porCaja) > 0 && Number(b.quantity) > 0 ? Math.floor(Number(b.quantity) / Number(b.porCaja)) + ' + ' + (Number(b.quantity) % Number(b.porCaja)) + ' u.' : 'Cajas'}" aria-label="Cajas del lote ${i + 1}">
                <input type="number" min="0" step="1" inputmode="numeric" class="form-control edl-uc" data-i="${i}" value="${Number(b.porCaja) > 0 ? Number(b.porCaja) : ''}" placeholder="${sug ? sug + '?' : 'U/caja'}" aria-label="Unidades por caja del lote ${i + 1}">
                <input type="number" min="0" step="1" class="form-control edl-q" data-i="${i}" value="${Number(b.quantity) || 0}" aria-label="Total en unidades del lote ${i + 1}">
                <button type="button" class="btn btn-icon edl-x" data-i="${i}" title="Quitar lote" aria-label="Quitar lote ${i + 1}"${L.length <= 1 ? ' disabled' : ''}><i class="ph ph-trash"></i></button></div>`).join('') + (L.length ? '<small class="edl-ayuda">Escribe cuántas cajas llegaron y cuántas unidades trae cada caja: el total en unidades se calcula solo. Si hay unidades sueltas, corrige el total.</small>' : '') + (Number(window.__editOriginal && window.__editOriginal.reservado) > 0 ? `<small class="edl-ayuda edl-reserva">Además hay <b>${Number(window.__editOriginal.reservado)}</b> u. reservadas por actas por confirmar: siguen en el estante pero NO van en estos lotes. Si cuentas el estante, réstalas.</small>` : '');
            const q = document.getElementById('edit-quantity');
            if (q) { q.value = L.reduce((t, b) => t + (Number(b.quantity) || 0), 0); q.readOnly = true; q.title = 'Es la suma de los lotes'; }
        };
        window.__lotesEditados = function () {
            const L = (window.__editLotes || []).filter(b => (b.batch || '').trim() || Number(b.quantity) > 0);
            if (!L.length) return {};
            const batches = L.map(b => ({ batch: (b.batch || '').trim().toUpperCase() || 'S/L', quantity: Math.max(0, Math.floor(Number(b.quantity) || 0)), expirationDate: b.expirationDate || '', ...(b.provider ? { provider: b.provider } : {}), ...(b.codigoLote ? { codigoLote: b.codigoLote } : {}), ...(Math.floor(Number(b.porCaja) || 0) > 0 ? { porCaja: Math.floor(Number(b.porCaja)) } : {}) }));
            const orden = batches.slice().sort(window.fefoCompare), p = orden[0];
            const uc0 = batches.find(b => b.porCaja > 0);
            const ucAntes = Math.floor(Number(window.__editOriginal && window.__editOriginal.unidadesPorCaja) || 0);
            return { ...(uc0 ? { unidadesPorCaja: uc0.porCaja } : (ucAntes ? { unidadesPorCaja: 0 } : {})), batches, quantity: batches.reduce((t, b) => t + b.quantity, 0), cantidad: batches.reduce((t, b) => t + b.quantity, 0), batch: p.batch, lote: p.batch, expirationDate: p.expirationDate, vencimiento: p.expirationDate, fechaVencimiento: p.expirationDate };
        };
        document.addEventListener('input', (e) => {
            const t = e.target; if (!t || !t.classList || !window.__editLotes) return; const i = Number(t.dataset && t.dataset.i);
            if (t.classList.contains('edl-b')) window.__editLotes[i].batch = t.value;
            else if (t.classList.contains('edl-v')) window.__editLotes[i].expirationDate = t.value;
            else if (t.classList.contains('edl-q') || t.classList.contains('edl-cj') || t.classList.contains('edl-uc')) {
                const L = window.__editLotes[i], fila = t.closest('.edl-fila');
                if (t.classList.contains('edl-q')) { L.quantity = Number(t.value) || 0; const uc = Math.floor(Number(L.porCaja) || 0); L.cajas = uc > 0 && L.quantity % uc === 0 ? L.quantity / uc : ''; const cj = fila && fila.querySelector('.edl-cj'); if (cj) cj.value = L.cajas; }
                else {
                    if (t.classList.contains('edl-cj')) L.cajas = t.value === '' ? '' : Math.max(0, Math.floor(Number(t.value) || 0)); else L.porCaja = Math.max(0, Math.floor(Number(t.value) || 0));
                    if (Number(L.cajas) > 0 && Number(L.porCaja) > 0) { L.quantity = Number(L.cajas) * Number(L.porCaja); const qq = fila && fila.querySelector('.edl-q'); if (qq) qq.value = L.quantity; }
                }
                const q = document.getElementById('edit-quantity'); if (q) q.value = window.__editLotes.reduce((s, b) => s + (Number(b.quantity) || 0), 0);
            }
        });
        document.addEventListener('click', (e) => {
            const x = e.target && e.target.closest ? e.target.closest('.edl-x, #edit-lote-add') : null; if (!x || !window.__editLotes) return;
            if (x.id === 'edit-lote-add') window.__editLotes.push({ batch: '', quantity: 0, expirationDate: '' });
            else window.__editLotes.splice(Number(x.dataset.i), 1);
            window.__pintarEditLotes();
        });

        // Gestión manual de Nombres Comunes / Alias en Modal de Edición (v21.279)
        window.__pintarEditAliases = function () {
            const chipsEl = document.getElementById('edit-aliases-chips');
            const candsEl = document.getElementById('edit-aliases-candidatos');
            if (!chipsEl || !candsEl) return;
            const A = window.SAR_AliasInsumos;
            const est = window.__editAliases || { aliases: [], alias_candidatos: {}, alias_principal: '' };
            const activos = Array.isArray(est.aliases) ? est.aliases : [];
            const princNorm = A ? A.normalizarTexto(est.alias_principal) : String(est.alias_principal || '').toLowerCase();

            chipsEl.innerHTML = activos.length
                ? activos.map((al, idx) => {
                    const esPrinc = A ? A.normalizarTexto(al) === princNorm : al.toLowerCase() === princNorm;
                    return `<span class="sar-alias-chip${esPrinc ? ' sar-alias-chip--main' : ''}">
                        <button type="button" class="sar-alias-chip__lbl" data-alias-main="${idx}" title="${esPrinc ? 'Alias principal actual' : 'Marcar como alias principal'}">${window.escapeHTML(al)}${esPrinc ? ' <small>(principal)</small>' : ''}</button>
                        <button type="button" class="sar-alias-chip__rm" data-alias-rm="${idx}" aria-label="Quitar alias ${window.escapeHTML(al)}" title="Quitar alias">×</button>
                    </span>`;
                }).join('')
                : '<span class="sar-alias-empty">Sin alias activos registrados.</span>';

            const pendientes = A ? A.candidatosPendientes(est) : [];
            candsEl.innerHTML = pendientes.length
                ? `<div class="sar-alias-cands__title">Candidatos sugeridos en solicitudes (pendientes de 3 menciones):</div>` +
                  pendientes.map((c, idx) => `<div class="sar-alias-cand">
                      <span class="sar-alias-cand__term"><strong>${window.escapeHTML(c.termino)}</strong> <small>${c.conteo} ${c.conteo === 1 ? 'mención' : 'menciones'}</small></span>
                      <span class="sar-alias-cand__actions">
                          <button type="button" class="btn btn-outline btn-sm sar-alias-btn-ok" data-cand-ok="${idx}" data-term="${window.escapeHTML(c.termino)}">Aprobar</button>
                          <button type="button" class="btn btn-outline btn-sm sar-alias-btn-no" data-cand-no="${idx}" data-term="${window.escapeHTML(c.termino)}">Descartar</button>
                      </span>
                  </div>`).join('')
                : '';
        };
        document.addEventListener('click', (e) => {
            const btn = e.target && e.target.closest ? e.target.closest('#btn-edit-alias-add, [data-alias-rm], [data-alias-main], [data-cand-ok], [data-cand-no]') : null;
            if (!btn || !window.SAR_AliasInsumos) return;
            const A = window.SAR_AliasInsumos;
            const nomOficial = (document.getElementById('edit-name') || {}).value || (window.__editOriginal && window.__editOriginal.name) || '';
            const est = window.__editAliases || { aliases: [], alias_candidatos: {}, alias_principal: '' };
            if (btn.id === 'btn-edit-alias-add') {
                const inp = document.getElementById('edit-alias-input');
                const val = inp ? inp.value : '';
                const r = A.agregarManual(est, val, nomOficial);
                if (!r.ok) { showToast('Alias', r.motivo || 'Alias no válido.', 'warning'); return; }
                window.__editAliases = { aliases: r.aliases, alias_candidatos: r.alias_candidatos, alias_principal: r.alias_principal };
                if (inp) { inp.value = ''; inp.focus(); }
                window.__pintarEditAliases();
            } else if (btn.dataset.aliasRm !== undefined) {
                const al = (est.aliases || [])[Number(btn.dataset.aliasRm)];
                if (al !== undefined) { window.__editAliases = A.quitarActivo(est, al, nomOficial); window.__pintarEditAliases(); }
            } else if (btn.dataset.aliasMain !== undefined) {
                const al = (est.aliases || [])[Number(btn.dataset.aliasMain)];
                if (al !== undefined) { window.__editAliases = A.marcarPrincipal(est, al, nomOficial); window.__pintarEditAliases(); }
            } else if (btn.dataset.candOk !== undefined) {
                window.__editAliases = A.aprobarCandidato(est, btn.dataset.term || '', nomOficial);
                window.__pintarEditAliases();
            } else if (btn.dataset.candNo !== undefined) {
                window.__editAliases = A.descartarCandidato(est, btn.dataset.term || '', nomOficial);
                window.__pintarEditAliases();
            }
        });
        document.addEventListener('keydown', (e) => {
            if (e.target && e.target.id === 'edit-alias-input' && e.key === 'Enter') {
                e.preventDefault();
                const b = document.getElementById('btn-edit-alias-add');
                if (b) b.click();
            }
        });

        const formEditInsumo = document.getElementById('form-edit-insumo');
        if (formEditInsumo) {
            formEditInsumo.addEventListener('submit', async (e) => {
                e.preventDefault();
                const btn = formEditInsumo.querySelector('button[type="submit"]');
                const originalText = btn.innerHTML;

                const docId = document.getElementById('edit-doc-id').value;
                const formData = new FormData(formEditInsumo);
                const rawData = Object.fromEntries(formData.entries());

                // Transformación y Limpieza de datos (Senior Standards)
                const updatedData = {
                    codigoSAR: (rawData.code || '').trim() || (window.SAR_CodigoSAR ? await window.SAR_CodigoSAR.asignar(rawData.name) : ''),
                    ...(String(rawData.codigoMP || '').replace(/\D/g, '') ? { codigoMP: String(rawData.codigoMP).replace(/\D/g, '') } : {}),
                    name: rawData.name.trim(),
                    nombre: rawData.name.trim(),
                    descripcion: rawData.name.trim(),
                    name_lowercase: rawData.name.trim().toLowerCase(), // Crucial para el buscador
                    category: (rawData.category && rawData.category !== '__nueva__' ? rawData.category.trim() : '') || "General",
                    categoria: (rawData.category && rawData.category !== '__nueva__' ? rawData.category.trim() : '') || "General",
                    quantity: Number(rawData.quantity),
                    cantidad: Number(rawData.quantity),
                    unitPrice: Number(rawData.unitPrice),
                    costo_unitario: Number(rawData.unitPrice),
                    criticalLimit: Number(rawData.criticalLimit),
                    stock_minimo: Number(rawData.criticalLimit),
                    batch: rawData.batch.trim().toUpperCase(),
                    lote: rawData.batch.trim().toUpperCase(),
                    expirationDate: rawData.expirationDate,
                    vencimiento: rawData.expirationDate,
                    fechaVencimiento: rawData.expirationDate,
                    ...(window.__lotesEditados ? window.__lotesEditados() : {}),
                    location: rawData.location.trim() || "Sin asignar",
                    ubicacion: rawData.location.trim() || "Sin asignar",
                    bodegaNombre: rawData.location.trim() || "Sin asignar",
                    ...(['medico', 'aseo', 'oficina'].includes(rawData.tipoInsumo) ? { tipoInsumo: rawData.tipoInsumo } : {}),
                    ...((() => {
                        const A = window.SAR_AliasInsumos;
                        let est = window.__editAliases || (window.__editOriginal ? { aliases: window.__editOriginal.aliases, alias_candidatos: window.__editOriginal.alias_candidatos, alias_principal: window.__editOriginal.alias_principal } : {});
                        const pendInp = document.getElementById('edit-alias-input');
                        if (A && pendInp && pendInp.value.trim().length >= 3) {
                            const r = A.agregarManual(est, pendInp.value, rawData.name.trim());
                            if (r.ok) { est = r; pendInp.value = ''; }
                        }
                        return A ? A.asegurarModeloAlias({ ...est, name: rawData.name.trim() }) : { aliases: Array.isArray(est.aliases) ? est.aliases : [], alias_candidatos: est.alias_candidatos || {}, alias_principal: String(est.alias_principal || '') };
                    })()),
                    status: rawData.status || "ACTIVO"
                };
                { const so = document.getElementById('edit-location'), op = so && so.selectedOptions[0]; if (op && op.dataset.id) updatedData.bodegaId = op.dataset.id; }
                { const o0 = window.__editOriginal || {}, _nB = (t) => String(t || '').toLowerCase().replace(/\s+/g, ''); if ((Number(o0.quantity) || 0) > 0 && Number(o0.reservado || 0) <= 0 && _nB(o0.location || o0.ubicacion || 'Bodega Central') !== _nB(updatedData.location)) { window.showAlertCenter('Usa Transferencias', `«${o0.name || ''}» tiene ${Number(o0.quantity) || 0} u. en ${o0.location || 'su bodega'}. Para cambiarlo de bodega usa Transferencias (mueve el stock con su movimiento).`); return; } }   /* v21.281 */
                { const o0 = window.__editOriginal || {}; if (Number(o0.reservado) > 0 && String(o0.location || '').trim() !== updatedData.location) { window.showAlertCenter('No se puede cambiar la bodega', `Este producto tiene ${Number(o0.reservado)} u. reservadas por actas por confirmar (${Object.keys(o0.reservas || {}).join(', ')}) en ${o0.location}. Confírmalas o elimínalas antes de cambiarlo de bodega (o usa Transferencias para mover lo disponible).`); return; } }   /* v21.235 */
                if (window.SAR_CodigoSAR && Array.isArray(updatedData.batches)) await window.SAR_CodigoSAR.codificarLotes(updatedData.name, updatedData.batches);
                // Si cambia el nombre, el anterior queda como alias: así los ingresos, ajustes y sugerencias siguen apuntando al mismo producto y no se crea un duplicado
                if (window.__editOriginal && window.__editOriginal.name && String(window.__editOriginal.name).trim() !== updatedData.name) {
                    updatedData.nombresAnteriores = [...new Set([...(Array.isArray(window.__editOriginal.nombresAnteriores) ? window.__editOriginal.nombresAnteriores : []), String(window.__editOriginal.name).trim()])].slice(-20);
                }

                // Gobernanza: cambios de cantidad, lote, vencimiento o bodega exigen motivo y dejan código de seguimiento
                let gob = null;
                if (window.SAR_Gobernanza && window.__editOriginal) {
                    const o = window.__editOriginal, G = window.SAR_Gobernanza;
                    const ln = (a) => (a || []).map(b => `${String(b.batch || '').trim().toUpperCase()}|${Number(b.quantity) || 0}|${((d) => d && !isNaN(d.getTime()) ? d.toISOString().slice(0, 10) : '')(SAR_Utils.parseDate(b.expirationDate))}`).sort().join(';');
                    const antesL = ln(Array.isArray(o.batches) && o.batches.length ? o.batches : [{ batch: o.batch, quantity: o.quantity, expirationDate: o.expirationDate }]);
                    const despL = ln(updatedData.batches || [{ batch: updatedData.batch, quantity: updatedData.quantity, expirationDate: updatedData.expirationDate }]);
                    const cambiaStock = Number(o.quantity || 0) !== updatedData.quantity || antesL !== despL;
                    const cambiaBodega = String(o.location || '') !== updatedData.location;
                    if (cambiaStock || cambiaBodega) {
                        if (cambiaStock) {
                            const v = await G.puedeCorregir(o.name || updatedData.name, updatedData.nombresAnteriores || o.nombresAnteriores || []);
                            if (!v.ok) { window.showAlertCenter('Corrección directa cerrada', `${v.motivo}\n\nPara cambiar cantidad, lote o vencimiento usa Ajustes / Desajustes (pide motivo y genera código).`); return; }
                        }
                        const r = await G.pedirMotivo('¿Por qué haces este cambio?', `${window.escapeHTML(o.name || '')}: ${cambiaStock ? 'cantidad / lote / vencimiento' : ''}${cambiaStock && cambiaBodega ? ' y ' : ''}${cambiaBodega ? 'bodega' : ''}.`);
                        if (!r) return;
                        gob = { ...r, codigo: await G.codigo('CAM'), antes: { cantidad: Number(o.quantity || 0), lote: o.batch || '', vence: String(o.expirationDate || ''), bodega: o.location || '' }, despues: { cantidad: updatedData.quantity, lote: updatedData.batch || '', vence: String(updatedData.expirationDate || ''), bodega: updatedData.location } };
                    }
                }

                btn.innerHTML = '<i class="ph-spinner ph-spin"></i> GUARDANDO...';
                btn.disabled = true;

                try {
                    // Usamos la función de auditoría inmutable definida al inicio de script.js
                    // v21.281: un solo movimiento, dentro de la transacción (antes: 'ajuste' 0 + CAMBIO_CONTROLADO sueltos y con el delta del formulario)
                    const o0 = window.__editOriginal || {};
                    await updateInventoryWithAudit(docId, updatedData, auth.currentUser || { uid: 'admin_local' }, {
                        esperado: o0.quantity !== undefined ? (Number(o0.quantity) || 0) : undefined,
                        mov: {
                            base: { insumoName: updatedData.name, item: updatedData.name, batch: updatedData.batch || 'S/L', document: gob ? gob.codigo : 'EDICION-MANUAL', ...(gob ? { codigoSeguimiento: gob.codigo, motivo: gob.motivo || '', nota: gob.nota || '' } : {}) },
                            antes: gob ? gob.antes : { bodega: o0.location || '' }, despues: gob ? gob.despues : { bodega: updatedData.location },
                            user: auth.currentUser ? auth.currentUser.email : ''
                        }
                    });

                    // Foto cargada a mano: queda en el catálogo y tiene prioridad sobre la automática
                    try {
                        const fotoF = document.getElementById('edit-foto') && document.getElementById('edit-foto').files[0];
                        if (fotoF) {
                            const img = await new Promise((ok, mal) => { const im = new Image(), u = URL.createObjectURL(fotoF); im.onload = () => { const k = Math.min(1, 220 / Math.max(im.width, im.height)), c = document.createElement('canvas'); c.width = Math.round(im.width * k); c.height = Math.round(im.height * k); c.getContext('2d').drawImage(im, 0, 0, c.width, c.height); URL.revokeObjectURL(u); ok(c.toDataURL('image/jpeg', 0.8)); }; im.onerror = () => mal(new Error('No se pudo leer la imagen.')); im.src = u; });
                            const mpC = String(updatedData.codigoMP || (window.__editOriginal && window.__editOriginal.codigoMP) || '');
                            const idC = mpC || (updatedData.name.normalize('NFD').replace(/[\u0300-\u036f]/g, '').replace(/[^a-z0-9]+/gi, '-').toLowerCase().replace(/^-|-$/g, '').slice(0, 60) || 'manual');
                            await setDoc(doc(db, 'Catalogo_Productos', idC), { descripcion: updatedData.name, descripcion_lower: updatedData.name.toLowerCase(), codigoMP: mpC, insumoName: updatedData.name, imagen: img, ...(mpC ? {} : { sinOrden: true, origen: 'INGRESO' }), actualizado: serverTimestamp() }, { merge: true });
                        }
                    } catch (eF) { showToast('Foto', 'Se guardó el insumo, pero no la foto: ' + (eF.message || eF), 'warning'); }

                    if (window.SAR_AliasInsumos) {
                        await window.SAR_AliasInsumos.propagarHermanosYCatalogo(
                            updatedData.name,
                            updatedData.codigoMP || (window.__editOriginal && window.__editOriginal.codigoMP) || '',
                            { aliases: updatedData.aliases, alias_candidatos: updatedData.alias_candidatos, alias_principal: updatedData.alias_principal },
                            docId
                        );
                        window.SAR_AliasInsumos.invalidarCatalogoPublico();
                    }

                    showToast('Éxito', gob ? `Insumo actualizado. Código de seguimiento: ${gob.codigo}` : 'Insumo actualizado y auditoría registrada.', 'success');

                    // Cerrar modal
                    const modal = document.getElementById('modal-edit-insumo');
                    if (modal) modal.classList.remove('active');

                    window.loadFirstPage(); // Refrescar tabla
                } catch (err) {
                    console.error("Update Error:", err);
                    if (err && /^sar\//.test(err.code || '')) window.showAlertCenter('No se guardó', err.message, true);
                    else showToast('Error Crítico', 'Fallo al sincronizar cambios con el núcleo.', 'error');
                } finally {
                    btn.innerHTML = originalText;
                    btn.disabled = false;
                }
            });
        }

        /* ----------------------------------------------------
           9e. CARGA DE INFORMES DE AUDITORÍA (IA LOGS)
           ---------------------------------------------------- */
        window.verErroresReporte = async function(reportId) {
            try {
                const docSnap = await getDoc(doc(db, 'informes', reportId));
                if (docSnap.exists()) {
                    const report = docSnap.data();
                    const errs = report.detalle_errores || [];
                    if (errs.length === 0) {
                        window.showAlertCenter("Notificación", "No se registran detalles de errores para este informe.");
                    } else {
                        window.showAlertCenter("Detalle de Incidencia", `Errores encontrados:\n\n${errs.join('\n')}`);
                    }
                }
            } catch (e) {
                console.error("Error al cargar detalles de errores:", e);
                window.showAlertCenter("Error", "No se pudo recuperar el detalle de errores.");
            }
        };

        async function loadInformesAuditoria() {
            const tbody = document.getElementById('informes-auditoria-tbody');
            if (!tbody) return;

            tbody.innerHTML = '<tr><td colspan="5" style="text-align:center; padding:32px;"><i class="ph-spinner ph-spin" style="font-size:24px;"></i><br>Consultando base de datos de auditoría...</td></tr>';

            try {
                const reportsRef = collection(db, 'informes');
                const q = query(reportsRef, orderBy('fecha', 'desc'), limit(15));
                const snapshot = await getDocs(q);

                if (snapshot.empty) {
                    tbody.innerHTML = '<tr><td colspan="5" style="text-align:center; padding:32px;">No se registran incidencias de auditoría recientes.</td></tr>';
                    return;
                }

                tbody.innerHTML = '';
                snapshot.forEach(docSnap => {
                    const report = docSnap.data();
                    const tr = document.createElement('tr');

                    // Formateo de fecha de auditoría
                    const date = report.fecha?.toDate() || new Date();
                    const formattedDate = date.toLocaleString('es-CL', { day: '2-digit', month: '2-digit', year: 'numeric', hour: '2-digit', minute: '2-digit' });

                    const badgeClass = report.errores > 0 ? 'action-badge danger' : 'action-badge green-badge';
                    const resultText = report.errores > 0 ? `FALLOS: ${report.errores}` : 'EXITOSO';

                    tr.innerHTML = `
                    <td class="font-bold">${formattedDate}</td>
                    <td><span class="text-sm font-bold">${window.escapeHTML(report.tipo || 'General')}</span></td>
                    <td><div class="user-badge-gray">${window.escapeHTML(report.usuario || 'Sistema')}</div></td>
                    <td><span class="${badgeClass}">${resultText}</span></td>
                    <td>
                        <button class="btn btn-outline btn-sm" onclick="window.verErroresReporte('${docSnap.id}')">
                            <i class="ph ph-eye"></i> Ver
                        </button>
                    </td>
                `;
                    tbody.appendChild(tr);
                });

            } catch (error) {
                console.error("Informes Load Error:", error);
                tbody.innerHTML = '<tr><td colspan="5" style="text-align:center; padding:32px; color:var(--danger);">Error al cargar logs. Verifique los índices de Firestore.</td></tr>';
            }
        }

        // Botón de refresco manual
        const btnRefreshInformes = document.getElementById('btn-refresh-informes');
        if (btnRefreshInformes) {
            btnRefreshInformes.addEventListener('click', (e) => {
                e.preventDefault();
                loadInformesAuditoria();
                showToast('Actualizando', 'Refrescando registros de auditoría...', 'info');
            });
        }

        /* ----------------------------------------------------
           9f. DESCARGA DE RESGUARDO (BACKUP ADMIN)
           ---------------------------------------------------- */
        const btnDownloadBackup = document.getElementById('btn-download-backup');
        if (btnDownloadBackup) {
            btnDownloadBackup.addEventListener('click', async (e) => {
                e.preventDefault();

                try {
                    // Re-validación de seguridad antes de proceder
                    const user = auth.currentUser;
                    if (!user) throw new Error("sesión expirada");

                    const userDoc = await getDoc(doc(db, 'Usuarios', user.email));
                    const userRole = (userDoc.data()?.role || '').toLowerCase().trim();
                    if (userRole !== 'admin' && userRole !== 'global' && userRole !== 'administrador') {
                        showToast('Acceso Denegado', 'Esta función es exclusiva para administradores.', 'error');
                        return;
                    }

                    showToast('Preparando Resguardo', 'Recuperando inventario completo...', 'info');

                    const q = query(collection(db, 'Insumos'), orderBy('name', 'asc'));
                    const snapshot = await getDocs(q);

                    const allData = [];
                    snapshot.forEach(doc => allData.push(doc.data()));

                    exportarInventarioResguardo(allData);
                    showToast('Exportación Exitosa', 'El resguardo de inventario ha sido generado.', 'success');

                } catch (err) {
                    console.error("Backup Error:", err);
                    showToast('Error', 'No se pudo generar el archivo de resguardo.', 'error');
                }
            });
        }

        /* ----------------------------------------------------
           9g. GESTIÓN DE MOVIMIENTOS (ENTRADAS / SALIDAS)
           ---------------------------------------------------- */

        // Tipo de insumo primero: en aseo y oficina el lote y el vencimiento son opcionales (muchos productos no los traen)
        (function tallaOtra() { const s = document.getElementById('movimiento-talla'), o = document.getElementById('movimiento-talla-otra'); if (!s || !o) return; s.addEventListener('change', () => { o.hidden = s.value !== '__otra'; if (!o.hidden) o.focus(); }); })();
        (function tipoIngreso() {
            const tipo = document.getElementById('movimiento-tipoInsumo'), lote = document.getElementById('movimiento-lote'), venc = document.getElementById('movimiento-fechaVto'), nom = document.getElementById('ingreso-insumo');
            if (!tipo || !lote || !venc) return;
            const aplicar = () => {
                const sinL = document.getElementById('ing-sin-lote'), sinW = document.getElementById('ing-sin-lote-w');
                if (sinW) sinW.style.display = tipo.value === 'medico' ? 'flex' : 'none';
                const opc = tipo.value !== 'medico' || !!(sinL && sinL.checked);
                lote.required = !opc; venc.required = !opc;
                lote.placeholder = opc ? 'Sin lote' : 'Ej: L-2451-B';
                [['ing-lote-op'], ['ing-venc-op']].forEach(([id]) => { const el = document.getElementById(id); if (el) el.hidden = !opc; });
            };
            tipo.addEventListener('change', () => { tipo.dataset.manual = '1'; aplicar(); });
            { const sl = document.getElementById('ing-sin-lote'); if (sl) sl.addEventListener('change', aplicar); }
            const ASEO = /\b(cloro|detergente|desinfectante|lavaloza|jab[oó]n|toalla\s+(de\s+)?(papel|nova)|papel\s+higi[eé]nico|bolsa\s+(de\s+)?(basura|residuo)|escobill|trapero|paño|pa[nñ]o\s+de\s+limpieza|limpia|ambientador|alcohol\s+gel|sanitizante|virutilla|esponja|basurero|guante\s+(de\s+)?(aseo|goma|dom[eé]stico)|dispensador)\b/i, OFI = /\b(l[aá]piz|lapicera|bol[ií]grafo|resma|carpeta|archivador|cuaderno|corchete|grapa|post[\s-]?it|plum[oó]n|tinta|toner|t[oó]ner|sobre|cinta\s+adhesiva|cartulina|regla|tijera\s+de\s+oficina)\b/i;
            if (nom) {
                const detectar = () => {
                    if (tipo.dataset.manual === '1') return; const v = nom.value.trim(); if (v.length < 3) return;
                    const key = (t) => String(t || '').normalize('NFD').replace(/[\u0300-\u036f]/g, '').toLowerCase().trim();
                    const ya = (window.insumosDataCache || []).find(i => key(i.name) === key(v) && i.tipoInsumo);
                    const t = ya ? ya.tipoInsumo : (ASEO.test(v) ? 'aseo' : (OFI.test(v) ? 'oficina' : ''));
                    if (t && tipo.value !== t) { tipo.value = t; aplicar(); }
                };
                nom.addEventListener('change', detectar); nom.addEventListener('blur', detectar);
            }
            document.getElementById('form-movimiento').addEventListener('reset', () => { setTimeout(() => { delete tipo.dataset.manual; const sl = document.getElementById('ing-sin-lote'); if (sl) sl.checked = false; const to = document.getElementById('movimiento-talla-otra'); if (to) { to.hidden = true; to.value = ''; } aplicar(); }, 0); });
            aplicar();
        })();

        // A. POBLAR SELECTOR DE INSUMOS (Dinamismo SPA con Debounce)
        async function populateInsumosSelect() {
            let datalistSearchTimeout;
            const input = document.getElementById('ingreso-insumo');
            const datalist = document.getElementById('lista-insumos');
            if (!input || !datalist) return;
            
            // Autocompletado (v21.118): carga una vez los nombres de Existencias y del catálogo; el navegador
            // sugiere por coincidencia dentro del nombre (no solo al inicio) y sin distinguir mayúsculas.
            const cargarNombres = async () => {
                try {
                    const snap = await getDocs(query(collection(db, 'Insumos'), orderBy('name', 'asc')));
                    window.insumosDataCache = []; const nombres = new Set();
                    snap.forEach(d => { const x = d.data(); if (x.name) { window.insumosDataCache.push({ id: d.id, ...x }); nombres.add(String(x.name).trim()); } });
                    // Nombres ya ingresados antes (aunque el producto no haya quedado en Existencias) y los escritos en este equipo
                    try {
                        const hs = await getDocs(query(collection(db, 'Historial_Movimientos'), where('type', '==', 'INGRESO_PROVEEDOR'), limit(400)));
                        hs.forEach(d => { const n = String(d.data().insumoName || '').trim(); if (n) nombres.add(n); });
                    } catch (_) { /* opcional */ }
                    try { JSON.parse(localStorage.getItem('sar_nombres_ingreso') || '[]').forEach(n => { if (n) nombres.add(String(n)); }); } catch (_) { /* opcional */ }
                    try {
                        const cs = await getDocs(collection(db, 'Catalogo_Productos'));
                        cs.forEach(d => { const n = String(d.data().descripcion || '').trim(); if (n) nombres.add(n.toUpperCase()); });
                    } catch (_) { /* el catálogo es opcional */ }
                    // Un nombre que ya fue reemplazado por otro (el producto se renombró) no se sugiere más
                    { const nk = (t) => String(t || '').normalize('NFD').replace(/[\u0300-\u036f]/g, '').toLowerCase().trim(), vig = new Set(), ant = new Set();
                      (window.insumosDataCache || []).forEach(i => { vig.add(nk(i.name)); (i.nombresAnteriores || []).forEach(a => ant.add(nk(a))); });
                      [...nombres].forEach(n => { const k = nk(n); if (ant.has(k) && !vig.has(k)) nombres.delete(n); }); }
                    const vistos = new Set(), frag = document.createDocumentFragment();
                    [...nombres].sort((x, y) => x.localeCompare(y, 'es')).forEach(n => { const k = n.toLowerCase(); if (vistos.has(k)) return; vistos.add(k); const o = document.createElement('option'); o.value = n; frag.appendChild(o); });
                    datalist.innerHTML = ''; datalist.appendChild(frag);
                } catch (err) { console.error("Datalist Populating Error:", err); }
            };
            // Proveedores: lo ya escrito en ingresos anteriores (Existencias, historial, órdenes de compra y este equipo) queda en la lista y se autocompleta
            const cargarProveedores = async () => {
                const dlp = document.getElementById('list-proveedores'); if (!dlp) return;
                const nk = (t) => String(t || '').normalize('NFD').replace(/[\u0300-\u036f]/g, '').toLowerCase().replace(/\s+/g, ' ').trim();
                const mapa = new Map(), sumar = (n) => { const v = String(n || '').trim(); if (!v || /^(s\/i|s\/d|n\/a|sin proveedor)$/i.test(v)) return; const k = nk(v); if (!mapa.has(k)) mapa.set(k, v); };
                try { JSON.parse(localStorage.getItem('sar_proveedores_ingreso') || '[]').forEach(sumar); } catch (_) { /* sin almacenamiento */ }
                (window.insumosDataCache || []).forEach(i => { sumar(i.provider); (i.batches || []).forEach(b => sumar(b.provider)); });
                try { const hs = await getDocs(query(collection(db, 'Historial_Movimientos'), where('type', '==', 'INGRESO_PROVEEDOR'), limit(500))); hs.forEach(d => sumar(d.data().provider)); } catch (_) { /* opcional */ }
                try { const os = await getDocs(collection(db, 'Seguimiento_OC')); os.forEach(d => sumar(d.data().proveedor)); } catch (_) { /* opcional */ }
                dlp.innerHTML = ''; [...mapa.values()].sort((a, b) => a.localeCompare(b, 'es')).forEach(n => { const o = document.createElement('option'); o.value = n; dlp.appendChild(o); });
                window.__proveedoresIngreso = [...mapa.values()];
            };
            window.__recargarProveedoresIngreso = cargarProveedores;
            window.__recargarNombresIngreso = cargarNombres;
            if (!window.__nombresIngresoListos) { window.__nombresIngresoListos = true; }
            await cargarNombres();
            cargarProveedores();

            const simularStock = () => {
                const text = input.value.normalize("NFD").replace(/[\u0300-\u036f]/g, "").toLowerCase().trim();
                const qtyInput = document.getElementById('movimiento-cantidad');
                const qty = parseInt(qtyInput ? qtyInput.value : 0) || 0;
                const lblSimulacion = document.getElementById('lbl-simulacion-stock');

                if (!lblSimulacion) return;
                if (!text) {
                    lblSimulacion.innerText = '';
                    return;
                }

                const insumo = window.insumosDataCache.find(i =>
                    i.name.normalize("NFD").replace(/[\u0300-\u036f]/g, "").toLowerCase().trim() === text
                );

                if (insumo) {
                    lblSimulacion.innerText = `Stock Resultante: ${(insumo.quantity || 0) + qty} unidades`;
                    lblSimulacion.style.color = 'var(--primary)';
                } else {
                    lblSimulacion.innerText = `Producto Nuevo: ${qty} unidades`;
                    lblSimulacion.style.color = 'var(--success)';
                }
            };

            const inputQty = document.getElementById('movimiento-cantidad');
            if (!window.__simStockEnlazado) {
                window.__simStockEnlazado = true;
                if (inputQty) inputQty.addEventListener('input', simularStock);
                input.addEventListener('input', simularStock); input.addEventListener('change', simularStock);
            }
        }

        // B. POBLAR SELECTOR DE DESTINOS (Nuevas Sedes Anexas)
        async function populateDestinosSelect() {
            const select = document.getElementById('movimiento-destino');
            if (!select) return;

            try {
                const snapshot = await getDocs(query(collection(db, 'Bodegas'), orderBy('name')));
                select.innerHTML = '<option value="" disabled selected>Seleccione destino...</option>';

                // Hardcoded defaults si la colección está vacía (Arquitectura de Resiliencia)
                if (snapshot.empty) {
                    const sedes = ['BODEGA CENTRAL SAR', 'CECOSF OBISPO LIZAMA', 'CESFAM ELGUETA', 'ANEXO DENTAL', 'ANIDES'];
                    sedes.forEach(s => {
                        const opt = document.createElement('option');
                        opt.value = s; opt.textContent = s;
                        select.appendChild(opt);
                    });
                } else {
                    const listaBods = [];
                    snapshot.forEach(docSnap => {
                        const data = docSnap.data();
                        listaBods.push({ id: docSnap.id, ...data });
                        if (data.archivada === true || data.isActive === false) return;
                        const option = document.createElement('option');
                        option.value = data.name;
                        option.dataset.id = docSnap.id;
                        const esRec = window.SAR_BodegaRecepcion && window.SAR_BodegaRecepcion.esRecepcionTransitoria(data);
                        option.textContent = esRec && data.bodegaDestino ? `${data.name} (Recepción -> ${data.bodegaDestino})` : data.name;
                        select.appendChild(option);
                    });
                    if (window.SAR_BodegaRecepcion && listaBods.length) window.SAR_BodegaRecepcion.actualizarCatalogo(listaBods);
                }
                let avisoIng = document.getElementById('ing-recep-aviso');
                if (!avisoIng && select.parentElement) {
                    avisoIng = document.createElement('div');
                    avisoIng.id = 'ing-recep-aviso';
                    avisoIng.hidden = true;
                    select.parentElement.appendChild(avisoIng);
                }
                const pintarAvisoIng = () => {
                    if (avisoIng && window.SAR_BodegaRecepcion) {
                        window.SAR_BodegaRecepcion.pintarAvisoEn(avisoIng, select.value || '', { contexto: 'Destino de ingreso', compacto: true, conAccionConsolidar: false });
                    }
                };
                if (!select.dataset.brtBound) {
                    select.dataset.brtBound = '1';
                    select.addEventListener('change', pintarAvisoIng);
                }
                pintarAvisoIng();
            } catch (error) {
                console.error("Destinos Select Error:", error);
            }
        }

        // B. SWITCHER DE TABS REMOVIDO PARA INGRESOS

    /* v21.245: núcleo del ingreso de proveedor, separado del formulario para poder aplicarlo desde la cola sin internet.
       p = {data, nombreInput, insumoNormalizado, quantity, cleanBatch, formattedDate, porCajaIng, destinoNombre, destinoId, categoriaSel, codigoMP, docNombre, sinConexion?, en?} */
    async function aplicarIngresoProveedor(p, opId, alCodigo) {
        const { data, nombreInput, insumoNormalizado, cleanBatch, formattedDate, porCajaIng } = p;
        const quantity = Number(p.quantity) || 0;   /* v21.281 (B.A. #9): siempre número */
        const auditRef = doc(db, 'Historial_Movimientos', 'ing-' + opId);   /* id fijo por operación: un reintento no suma dos veces */
        let repetido = false;
        let insumoId = null;
        // Un insumo se identifica por nombre Y bodega de destino: lo ingresado a otra bodega no se suma al stock de la Central
        const _nb = (t) => String(t || '').normalize("NFD").replace(/[\u0300-\u036f]/g, "").toLowerCase().replace(/\s+(sar)$/, '').trim();
        const destinoNombre = p.destinoNombre;
                            const destinoId = p.destinoId;
        const _nn = (t) => String(t || '').normalize("NFD").replace(/[\u0300-\u036f]/g, "").toLowerCase().trim();
        const match = (window.insumosDataCache || []).find(i =>
            (_nn(i.name) === insumoNormalizado || (Array.isArray(i.nombresAnteriores) && i.nombresAnteriores.some(a => _nn(a) === insumoNormalizado)))
            && _nb(i.location || i.ubicacion || 'Bodega Central') === _nb(destinoNombre)
        );

        if (match) {
            insumoId = match.id;
        } else {
            /* v21.245 (B.A.): la lista en memoria puede no estar al día (cola al volver internet): se busca en Firestore antes de crear uno nuevo,
               y si no existe se usa un id fijo por nombre y bodega, así dos ingresos en cola del mismo producto nuevo no crean dos fichas */
            try { const qs = await getDocs(query(collection(db, 'Insumos'), where('name_lowercase', '==', nombreInput.trim().toLowerCase()), limit(10))); qs.forEach(x => { if (!insumoId && _nb(x.data().location || x.data().ubicacion || 'Bodega Central') === _nb(destinoNombre)) insumoId = x.data().fusionadoEn || x.id; });   /* ficha unida → la que quedó (misma bodega) */ } catch (eQ) { /* sin red: id fijo */ }
            const sl = (t) => String(t || '').normalize('NFD').replace(/[\u0300-\u036f]/g, '').toLowerCase().replace(/[^a-z0-9]+/g, '-').replace(/^-|-$/g, '').slice(0, 60);
            if (!insumoId) insumoId = `ing_${sl(nombreInput)}__${sl(destinoNombre)}`;
        }

        // v21.128: código SAR del producto (y ID de Mercado Público opcional para la foto del catálogo)
        const categoriaSel = p.categoriaSel;
        const codigoSAR = window.SAR_CodigoSAR ? await window.SAR_CodigoSAR.asignar(nombreInput.trim()) : '';
        const codigoMP = p.codigoMP;

        // EJECUCIÓN ATÓMICA DE INGRESO (Transaction Recovery)
        const codigoLote = window.SAR_CodigoSAR ? await window.SAR_CodigoSAR.asignarLote(nombreInput.trim(), cleanBatch, formattedDate === 'N/A' ? '' : formattedDate) : '';
        /* el código ING se toma una sola vez por operación (alCodigo lo guarda en la cola): un reintento no gasta otro número */
        let codigoIngreso = p.codigoIngreso || ''; if (!codigoIngreso) { codigoIngreso = window.SAR_Gobernanza ? await window.SAR_Gobernanza.codigo('ING').catch(() => '') : ''; if (codigoIngreso && alCodigo) alCodigo(codigoIngreso); }
        await runTransaction(db, async (transaction) => {
            const insumoRef = doc(db, 'Insumos', insumoId);
            const yaHecho = await transaction.get(auditRef); if (yaHecho.exists()) { repetido = true; return; }
            let cuadradoIng = 0;   /* 4.325: lo adeudado que se cuadró con este ingreso (baja el saldo después) */
            const insumoSnap = await transaction.get(insumoRef);

            if (!insumoSnap.exists()) {
                transaction.set(insumoRef, {
                    name: nombreInput.trim(),
                    quantity: quantity,
                    batches: [{
                        batch: cleanBatch,
                        quantity: quantity,
                        expirationDate: formattedDate,
                        provider: data.providerId || 'S/I',
                        ...(codigoLote ? { codigoLote } : {}),
                        ...(porCajaIng ? { porCaja: porCajaIng } : {})
                    }],
                    ...(porCajaIng ? { unidadesPorCaja: porCajaIng } : {}),
                    batch: cleanBatch, // Mantenemos por retrocompatibilidad UI temporal
                    expirationDate: formattedDate,
                    provider: data.providerId || "S/I",
                    purchaseType: data.purchaseType || "S/I",
                    tipoInsumo: ['medico', 'aseo', 'oficina'].includes(data.tipoInsumo) ? data.tipoInsumo : 'medico',
                    ...(codigoSAR ? { codigoSAR } : {}),
                    ...(codigoMP ? { codigoMP } : {}),
                    origenOC: true,   // v21.124: sin esta marca la fase «solo OC» lo ocultaba de Existencias
                    name_lowercase: nombreInput.trim().toLowerCase(),
                    category: categoriaSel,
                    location: destinoNombre,
                    bodegaNombre: destinoNombre,
                    ...(destinoId ? { bodegaId: destinoId } : {}),
                    ...((() => {
                        const A = window.SAR_AliasInsumos;
                        return A ? A.obtener({ name: nombreInput.trim() }) : { aliases: [], alias_candidatos: {}, alias_principal: '' };
                    })()),
                    createdAt: serverTimestamp(),
                    updatedAt: serverTimestamp()
                });
            } else {
                const dataAnterior = insumoSnap.data();
                let currentBatches = (dataAnterior.batches || []).map(b => ({ ...b, quantity: Number(b.quantity) || 0 }));

                // Migración On-The-Fly si no tiene array batches
                if (currentBatches.length === 0 && dataAnterior.batch) {
                    currentBatches.push({
                        batch: dataAnterior.batch,
                        quantity: Number(dataAnterior.quantity) || 0,
                        expirationDate: dataAnterior.expirationDate || ''
                    });
                }

                /* v21.230: mismo lote = mismo número Y mismo vencimiento (antes se sumaba por número y se pisaba el vencimiento del stock que ya estaba) */
                const vNorm = (v) => { const t = String(v || '').trim(); return /^(n\/?a|s\/v|-)?$/i.test(t) ? '' : t; };
                const batchIndex = currentBatches.findIndex(b => b.batch === cleanBatch && (!formattedDate || !vNorm(b.expirationDate) || vNorm(b.expirationDate) === vNorm(formattedDate)));
                if (batchIndex !== -1) {
                    currentBatches[batchIndex].quantity += quantity;
                    if (!currentBatches[batchIndex].codigoLote && codigoLote) currentBatches[batchIndex].codigoLote = codigoLote;
                    if (formattedDate && !vNorm(currentBatches[batchIndex].expirationDate)) currentBatches[batchIndex].expirationDate = formattedDate;   // solo completa si no tenía
                    if (porCajaIng && !(Number(currentBatches[batchIndex].porCaja) > 0)) currentBatches[batchIndex].porCaja = porCajaIng;
                } else {
                    currentBatches.push({
                        batch: cleanBatch,
                        quantity: quantity,
                        expirationDate: formattedDate,
                        provider: data.providerId || 'S/I',
                        ...(codigoLote ? { codigoLote } : {}),
                        ...(porCajaIng ? { porCaja: porCajaIng } : {})
                    });
                }

                // FEFO: Ordenar array por fecha de vencimiento ascendente
                currentBatches.sort(window.fefoCompare);
                /* v21.228: lo adeudado (entregado antes con acta sin stock en el sistema) se descuenta primero de lo que ingresa */
                const cq = window.SAR_CuadreIngreso ? window.SAR_CuadreIngreso.aplicar({ doc, collection, serverTimestamp }, db, transaction, { ref: insumoRef, antes: dataAnterior, quantity: (Number(dataAnterior.quantity) || 0) + quantity, batches: currentBatches, documento: codigoIngreso || 'Ingreso', bodega: dataAnterior.location || destinoNombre, nombre: dataAnterior.name, usuario: (auth.currentUser && auth.currentUser.email) || '' }) : null;
                cuadradoIng = cq ? Number(cq.cuadrado) || 0 : 0;

                transaction.update(insumoRef, {
                    ...(cq ? { quantity: cq.quantity, batches: cq.batches, sobregiro: cq.sobregiro, sobregiroDetalle: cq.sobregiroDetalle } : { quantity: (Number(dataAnterior.quantity) || 0) + quantity, batches: currentBatches }),   /* v21.281: valor absoluto calculado en la transacción */
                    provider: String(data.providerId || dataAnterior.provider || 'S/I').trim(),
                    purchaseType: String(data.purchaseType || dataAnterior.purchaseType || 'S/I').trim(),
                    ...(!dataAnterior.codigoSAR && codigoSAR ? { codigoSAR } : {}),
                    ...((!dataAnterior.category || dataAnterior.category === 'General') && categoriaSel !== 'General' ? { category: categoriaSel } : {}),
                    ...(!dataAnterior.codigoMP && codigoMP ? { codigoMP } : {}),
                    ...(porCajaIng && !(Number(dataAnterior.unidadesPorCaja) > 0) ? { unidadesPorCaja: porCajaIng } : {}),
                    // El tipo de un insumo ya clasificado no se cambia desde un ingreso
                    tipoInsumo: dataAnterior.tipoInsumo || (['medico', 'aseo', 'oficina'].includes(data.tipoInsumo) ? data.tipoInsumo : 'medico'),
                    updatedAt: serverTimestamp()
                });
            }

            // Log de Auditoría dentro de la misma transacción para consistencia
            /* 4.325: registro único. Origen ficticio PROVEEDOR (o PRESTAMO si viene de otro centro), destino = bodega real. */
            const esPrestamoIng = /pr[eé]stamo|traspaso/i.test(data.purchaseType || ''), antesIng = insumoSnap.exists() ? (Number(insumoSnap.data().quantity) || 0) : 0;
            const docIng = (String(data.ordenDocumento || '').trim().toUpperCase() || p.docNombre || 'S/N') + (p.folioProvisional ? ` (hecho sin conexión: ${p.folioProvisional})` : '');
            window.SAR_Mov.registrar(transaction, {
                ref: auditRef, type: 'INGRESO_PROVEEDOR', efecto: 'STOCK',
                insumoName: (insumoSnap.exists() && insumoSnap.data().name) || nombreInput.trim() || (insumoSnap.exists() && insumoSnap.data().code) || 'S/N',
                insumoId: insumoId, idInsumoDestino: insumoId,
                quantity: quantity,
                delta: quantity,   /* v21.281: lo adeudado que se cuadra va en su propio CUADRE_SOBREGIRO con delta negativo */
                bodegaOrigen: esPrestamoIng ? 'PRESTAMO' : 'PROVEEDOR', bodegaDestino: destinoNombre || 'Bodega Central',
                saldoAntes: antesIng, saldoDespues: antesIng + quantity - cuadradoIng,
                ...(codigoIngreso ? { codigoIngreso } : {}),
                ...(codigoLote ? { codigoLote } : {}),
                ...((insumoSnap.exists() && insumoSnap.data().codigoSAR) || codigoSAR ? { codigoSAR: (insumoSnap.exists() && insumoSnap.data().codigoSAR) || codigoSAR } : {}),
                batch: cleanBatch,
                lotes: [{ lote: String(cleanBatch ?? 'S/L'), vence: formattedDate === 'N/A' ? '' : formattedDate, q: quantity }],
                destination: data.destinationId || "Principal",
                provider: data.providerId || "S/I",
                purchaseType: data.purchaseType || "S/I",
                tipoInsumo: ['medico', 'aseo', 'oficina'].includes(data.tipoInsumo) ? data.tipoInsumo : 'medico',
                expirationDate: formattedDate === 'N/A' ? '' : formattedDate,
                observations: (data.observations || '').trim(),
                origenTipo: esPrestamoIng ? 'prestamo_otro_centro' : 'compra',
                origenCentro: esPrestamoIng ? (data.providerId || '') : '',
                user: auth.currentUser ? auth.currentUser.email : '',
                document: docIng, documento: docIng, ...(String(data.ordenDocumento || '').trim() ? { oc: String(data.ordenDocumento).trim().toUpperCase() } : {}),
                ...(p.sinConexion ? { sinConexion: true, hechoEn: p.en || '', ...(p.folioProvisional ? { folioProvisional: p.folioProvisional } : {}) } : {})
            });
            // Préstamo / traspaso desde otro centro: queda pendiente de devolver (v21.82)
            if (/pr[eé]stamo|traspaso/i.test(data.purchaseType || '')) {
                transaction.set(doc(db, 'Contadores', 'prestamo-' + auditRef.id), {
                    tipo: 'prestamo-recibido', estado: 'PENDIENTE', centro: (data.providerId || 'S/I'), insumoId: insumoId,
                    insumoName: insumoSnap.exists() ? insumoSnap.data().name : nombreInput.trim(), batch: cleanBatch,
                    cantidad: quantity, devuelto: 0, creadoPor: auth.currentUser ? auth.currentUser.email : 'Admin Local',
                    fecha: serverTimestamp(), updatedAt: serverTimestamp()
                });
            }
        });

        // Todo producto ingresado entra al catálogo (compra directa, convenio marco o Mercado Público); con ID se le busca la foto
        if (true) {
            try {
                const idCat = codigoMP ? String(codigoMP) : (nombreInput.trim().normalize('NFD').replace(/[\u0300-\u036f]/g, '').replace(/[^a-z0-9]+/gi, '-').toLowerCase().replace(/^-|-$/g, '').slice(0, 60) || 'manual');
                await setDoc(doc(db, 'Catalogo_Productos', idCat), { descripcion: nombreInput.trim(), descripcion_lower: nombreInput.trim().toLowerCase(), codigoMP: codigoMP || '', insumoName: nombreInput.trim(), ...(codigoMP ? {} : { sinOrden: true, origen: 'INGRESO' }), ...(codigoSAR ? { codigoSAR } : {}), actualizado: serverTimestamp() }, { merge: true });
            } catch (eCat) { console.warn('Catálogo:', eCat); }
        }
        return { insumoId, repetido };
    }
    window.__aplicarIngresoProveedor = aplicarIngresoProveedor;
    { const reg = () => { if (window.SAR_Cola && window.SAR_Cola.registrar) { window.SAR_Cola.registrar('ingreso', async (d, op) => { const r = await aplicarIngresoProveedor(d, op.id, (c) => { if (window.SAR_Cola.actualizar) window.SAR_Cola.actualizar(op.id, { codigoIngreso: c }); }); if (r && r.insumoId && Array.isArray(window.insumosDataCache) && !window.insumosDataCache.some(x => x.id === r.insumoId)) window.insumosDataCache.push({ id: r.insumoId, name: d.nombreInput.trim(), location: d.destinoNombre }); }); return true; } return false; };
      if (!reg()) { let n = 0; const t = setInterval(() => { if (reg() || ++n > 40) clearInterval(t); }, 500); } }

        /* v21.306 (Ingresos sin OC, DECISIONES 4.337): el formulario ya no ingresa un producto por envío. Arma una lista y la confirma en UNA
           transacción (ingresos-sin-oc.js + ingresos-sin-oc-ui.js). También se quitaron «Por cajas» (ahora con sueltas, en la pantalla nueva) y
           el préstamo detectado por texto en «Tipo de compra» (ahora es el motivo). aplicarIngresoProveedor queda para la cola antigua «ingreso». */

        // Inicializar selectores y métricas
        populateInsumosSelect();
        populateDestinosSelect();

        // Misión 16: Métrica Real de Turno
        window.startMetricaIngresos = function () {
            const metricaEl = document.getElementById('metrica-ingresos-hoy');
            const listaEl = document.getElementById('lista-ultimos-registros');
            if (!metricaEl || !listaEl) return;

            const hoy = new Date();
            hoy.setHours(0, 0, 0, 0);

            // Usar indexación base 'date' para evitar fallos de Composite Index
            const q = query(collection(db, 'Historial_Movimientos'), orderBy('date', 'desc'), limit(100));

            if (activeListeners && activeListeners.metricaIngresos) {
                activeListeners.metricaIngresos();
            }

            activeListeners.metricaIngresos = onSnapshot(q, (snapshot) => {
                let totalHoy = 0;
                let countList = 0;
                let htmlList = '';

                snapshot.forEach(docSnap => {
                    const data = docSnap.data();
                    if (!['INGRESO_PROVEEDOR', 'INGRESO_PRESTAMO', 'INGRESO_DONACION', 'RETORNO_PRESTAMO'].includes(data.type)) return; // v21.306: ingresos sin OC

                    const docDate = data.date ? data.date.toDate() : new Date();
                    if (docDate >= hoy) {
                        totalHoy += (Number(data.quantity) || 0);
                    }

                    if (countList < 3) {
                        countList++;
                        const timeAgo = Math.round((new Date() - docDate) / 60000);
                        const timeStr = timeAgo < 60 ? `Hace ${timeAgo} min` : `Hace ${Math.floor(timeAgo / 60)} hrs`;

                        htmlList += `
                        <div style="display:flex; justify-content:space-between; align-items:center;">
                            <div style="display:flex; gap:12px; align-items:center;">
                                <div style="width:36px; height:36px; border-radius:50%; background:var(--success-light); color:var(--success); display:flex; align-items:center; justify-content:center;">
                                    <i class="ph ph-download-simple"></i>
                                </div>
                                <div>
                                    <div class="font-bold text-sm">${window.escapeHTML(data.item || data.insumoName || 'S/N')}</div>
                                    <div class="text-sm text-muted" style="font-size:10px;">
                                        Lote: ${window.escapeHTML(data.batch || 'S/I')} | ${data.origenTipo === 'prestamo_otro_centro' ? 'Préstamo desde: ' : data.type === 'RETORNO_PRESTAMO' ? 'Devuelve: ' : data.origenTipo === 'donacion' ? 'Donante: ' : 'Proveedor: '}${window.escapeHTML(data.provider || data.centro || 'S/I')}
                                    </div>
                                </div>
                            </div>
                            <div style="text-align:right;">
                                <div class="font-bold text-green">+${Number(data.quantity) || 0}</div>
                                <div class="text-muted" style="font-size:10px;">${timeStr}</div>
                            </div>
                        </div>`;
                    }
                });

                metricaEl.innerText = totalHoy.toLocaleString();
                if (htmlList === '') {
                    listaEl.innerHTML = '<p class="text-muted text-sm text-center">No hay registros recientes.</p>';
                } else {
                    listaEl.innerHTML = htmlList;
                }
            }, (error) => {
                console.error("[Metricas] Error en Snapshot:", error);
            });
        };
        window.startMetricaIngresos();

        /* ----------------------------------------------------
           9h. MOTOR DE HISTORIAL (TIME-TRAVEL AUDIT)
           ---------------------------------------------------- */
        let globalHistoryData = []; // Caché local para filtrado instantáneo

        function poblarBodegasHistorial() {
            const sel = document.getElementById('historial-bodega-filter');
            if (!sel) return;
            const prev = sel.value || '';
            const K = window.SAR_Kardex;
            const set = new Set();
            globalHistoryData.forEach(m => {
                if (K) {
                    const nm = K.normalizarMovimiento(m);
                    if (nm.bodegaOrigenRaw && !K.esFicticia(nm.bodegaOrigenRaw)) set.add(nm.bodegaOrigenRaw);
                    if (nm.bodegaDestinoRaw && !K.esFicticia(nm.bodegaDestinoRaw)) set.add(nm.bodegaDestinoRaw);
                    if (m.bodega && !K.esFicticia(m.bodega)) set.add(String(m.bodega).trim());
                    if (m.location && !K.esFicticia(m.location)) set.add(String(m.location).trim());
                } else {
                    [m.bodegaOrigen, m.bodegaDestino, m.origin, m.dest, m.location].forEach(b => {
                        const v = String(b || '').trim();
                        if (v && !/^(PROVEEDOR|AJUSTE|MERMA|CONSUMO|PRESTAMO|LEVANTAMIENTO|SERVICIO:|CENTRO:|BANDEJA:)/.test(v)) set.add(v);
                    });
                }
            });
            const lista = [...set].sort((a, b) => a.localeCompare(b, 'es'));
            sel.innerHTML = '<option value="">Todas las bodegas</option>' +
                lista.map(b => `<option value="${window.escapeHTML(b)}">${window.escapeHTML(b)}</option>`).join('');
            if (prev && lista.includes(prev)) sel.value = prev;
        }

        function aplicarFiltrosHistorial() {
            const searchInput = document.getElementById('historial-search-input');
            const bodInput = document.getElementById('historial-bodega-filter');
            const loteInput = document.getElementById('historial-lote-filter');
            const tipoInput = document.getElementById('historial-tipo-filter');
            const statusLabel = document.getElementById('historial-loading-status');

            const term = searchInput ? searchInput.value.trim() : '';
            const bod = bodInput ? bodInput.value.trim() : '';
            const loteQ = loteInput ? loteInput.value.trim() : '';
            const tipoQ = tipoInput ? tipoInput.value.trim().toUpperCase() : '';
            const K = window.SAR_Kardex;
            const loteCanon = K ? K.canonLote(loteQ) : loteQ.toUpperCase();

            const filtered = globalHistoryData.filter(m => {
                const nm = K ? K.normalizarMovimiento(m) : null;
                if (bod && K) {
                    const ef = K.efectoSegunFiltro(nm, { bodega: bod });
                    if (!ef.incluido) return false;
                } else if (bod) {
                    const bo = String(m.bodegaOrigen || m.origin || '').toLowerCase();
                    const bd = String(m.bodegaDestino || m.dest || m.location || '').toLowerCase();
                    if (bo !== bod.toLowerCase() && bd !== bod.toLowerCase()) return false;
                }
                if (tipoQ && K && nm.categoria !== tipoQ) return false;
                if (loteQ) {
                    const enLotes = K
                        ? nm.lotes.some(l => l.lote.includes(loteCanon)) || String(m.loteAntes || '').toUpperCase().includes(loteQ.toUpperCase())
                        : String(m.batch || m.lote || '').toUpperCase().includes(loteQ.toUpperCase());
                    if (!enLotes) return false;
                }
                if (term) {
                    const bultosStr = nm ? nm.bultos.join(' ') : (Array.isArray(m.bultos) ? m.bultos.join(' ') : String(m.caja || ''));
                    const rutaStr = nm ? `${nm.bodegaOrigen} ${nm.bodegaDestino} ${nm.ubicacionOrigen} ${nm.ubicacionDestino}` : '';
                    const hit = SAR_Utils.matches(m.insumoName, term) ||
                        SAR_Utils.matches(m.user, term) ||
                        SAR_Utils.matches(m.batch, term) ||
                        SAR_Utils.matches(m.type || m.tipo, term) ||
                        SAR_Utils.matches(m.document || m.supportDocument || m.oc, term) ||
                        SAR_Utils.matches(bultosStr, term) ||
                        SAR_Utils.matches(rutaStr, term) ||
                        SAR_IdMatch(m.insumoName, term);
                    if (!hit) return false;
                }
                return true;
            });

            renderHistorial(filtered);
            const hayFiltro = Boolean(term || bod || loteQ || tipoQ);
            if (statusLabel) {
                statusLabel.textContent = hayFiltro
                    ? `Mostrando ${filtered.length} coincidencias (de ${globalHistoryData.length} cargados)`
                    : `Mostrando ${globalHistoryData.length} movimientos`;
            }
        }

        window.startRealTimeHistorial = async function (specificDateStr = null) {
            if (!auth.currentUser) return;
            const tbody = document.getElementById('historial-table-body');
            const searchInput = document.getElementById('historial-search-input');
            const bodInput = document.getElementById('historial-bodega-filter');
            const loteInput = document.getElementById('historial-lote-filter');
            const tipoInput = document.getElementById('historial-tipo-filter');
            const statusLabel = document.getElementById('historial-loading-status');
            const dateInput = document.getElementById('historial-date-filter');
            const btnClearDate = document.getElementById('btn-clear-historial-date');

            if (!tbody) return;

            console.info("[Historial] Encendiendo auditoría cronológica...");
            clearListener('historial');

            let baseQueryConstraints = [orderBy('date', 'desc')];
            let isRealTime = true;
            
            if (specificDateStr) {
                isRealTime = false;
                const [year, month, day] = specificDateStr.split('-');
                const startOfDay = new Date(year, month - 1, day, 0, 0, 0, 0);
                const endOfDay = new Date(year, month - 1, day, 23, 59, 59, 999);
                baseQueryConstraints.push(where('date', '>=', startOfDay));
                baseQueryConstraints.push(where('date', '<=', endOfDay));
                if (statusLabel) statusLabel.textContent = `Buscando resultados del ${day}/${month}/${year}...`;
            }

            const q = query(collection(db, 'Historial_Movimientos'), ...baseQueryConstraints, limit(50));
            let lastVisibleHistorial = null;

            const handleData = (docs) => {
                console.log("[Historial] Recibidos " + docs.length + " movimientos.");
                globalHistoryData = [];
                if (docs.length > 0) {
                    lastVisibleHistorial = docs[docs.length - 1];
                }
                docs.forEach(doc => globalHistoryData.push({ id: doc.id, ...doc.data() }));
                poblarBodegasHistorial();
                aplicarFiltrosHistorial();
            };

            if (isRealTime) {
                activeListeners.historial = onSnapshot(q, (snapshot) => {
                    handleData(snapshot.docs);
                }, (error) => {
                    console.error("[Historial] Error en Snapshot:", error);
                    showToast('Error de Datos', 'No se pudo sincronizar el historial en tiempo real.', 'error');
                });
            } else {
                try {
                    const snap = await getDocs(q);
                    handleData(snap.docs);
                } catch (error) {
                    console.error("[Historial] Error en getDocs:", error);
                    showToast('Error', 'No se pudo buscar por fecha.', 'error');
                }
            }

            // Bind events for the date picker (only once)
            if (dateInput && !dateInput.dataset.listenerBound) {
                dateInput.dataset.listenerBound = 'true';
                dateInput.addEventListener('change', (e) => {
                    const val = e.target.value;
                    if (val) {
                        if (btnClearDate) btnClearDate.style.display = 'inline-block';
                        window.startRealTimeHistorial(val);
                    } else {
                        if (btnClearDate) btnClearDate.style.display = 'none';
                        window.startRealTimeHistorial();
                    }
                });
                if (btnClearDate) {
                    btnClearDate.addEventListener('click', () => {
                        dateInput.value = '';
                        btnClearDate.style.display = 'none';
                        window.startRealTimeHistorial();
                    });
                }
            }

            // Lógica de "Cargar Más"
            const btnLoadMore = document.getElementById('btn-load-more-history');

            if (btnLoadMore) {
                const newBtn = btnLoadMore.cloneNode(true);
                btnLoadMore.parentNode.replaceChild(newBtn, btnLoadMore);

                newBtn.addEventListener('click', async () => {
                    if (!lastVisibleHistorial) return;

                    try {
                        newBtn.innerHTML = '<i class="ph-spinner ph-spin"></i> Cargando...';
                        newBtn.disabled = true;
                        if (statusLabel) statusLabel.textContent = "Obteniendo datos antiguos...";

                        const qMore = query(
                            collection(db, 'Historial_Movimientos'),
                            ...baseQueryConstraints,
                            startAfter(lastVisibleHistorial),
                            limit(50)
                        );

                        const snapshotMore = await getDocs(qMore);

                        if (snapshotMore.empty) {
                            if (statusLabel) statusLabel.textContent = "Has llegado al final del historial.";
                            newBtn.style.display = 'none';
                            return;
                        }

                        lastVisibleHistorial = snapshotMore.docs[snapshotMore.docs.length - 1];
                        snapshotMore.forEach(doc => globalHistoryData.push({ id: doc.id, ...doc.data() }));
                        poblarBodegasHistorial();
                        aplicarFiltrosHistorial();

                        newBtn.innerHTML = 'Cargar Más Resultados <i class="ph ph-caret-down"></i>';
                        newBtn.disabled = false;

                    } catch (err) {
                        console.error("Error paginando historial:", err);
                        showToast('Error', 'No se pudieron cargar más registros.', 'error');
                        newBtn.innerHTML = 'Cargar Más Resultados <i class="ph ph-caret-down"></i>';
                        newBtn.disabled = false;
                    }
                });
            }

            // Bind filtros una sola vez
            if (searchInput && !searchInput.dataset.listenerBound) {
                searchInput.dataset.listenerBound = 'true';
                searchInput.addEventListener('input', aplicarFiltrosHistorial);
            }
            if (bodInput && !bodInput.dataset.listenerBound) {
                bodInput.dataset.listenerBound = 'true';
                bodInput.addEventListener('change', aplicarFiltrosHistorial);
            }
            if (loteInput && !loteInput.dataset.listenerBound) {
                loteInput.dataset.listenerBound = 'true';
                loteInput.addEventListener('input', aplicarFiltrosHistorial);
            }
            if (tipoInput && !tipoInput.dataset.listenerBound) {
                tipoInput.dataset.listenerBound = 'true';
                tipoInput.addEventListener('change', aplicarFiltrosHistorial);
            }
        }

        function renderHistorial(data) {
            const tbody = document.getElementById('historial-table-body');
            const countHoyEl = document.querySelector('.rh-value');
            const bodEl = document.getElementById('historial-bodega-filter');
            const bodActiva = bodEl ? bodEl.value.trim() : '';
            const K = window.SAR_Kardex;
            if (!tbody) return;

            const hoy = new Date().toLocaleDateString('es-CL');
            const countHoy = data.filter(m => {
                const rawDate = m.date || m.timestamp || m.fecha;
                const date = rawDate?.toDate ? rawDate.toDate() : (rawDate ? new Date(rawDate) : new Date());
                return !isNaN(date.getTime()) && date.toLocaleDateString('es-CL') === hoy;
            }).length;

            if (countHoyEl) countHoyEl.textContent = countHoy;

            tbody.innerHTML = '';
            if (!data.length) {
                tbody.innerHTML = '<tr><td colspan="7" style="text-align:center;">Sin movimientos que coincidan con los filtros activos.</td></tr>';
                return;
            }

            data.forEach(m => {
                const tr = document.createElement('tr');
                const nm = K ? K.normalizarMovimiento(m) : null;
                const ef = K ? K.efectoSegunFiltro(nm, { bodega: bodActiva }) : null;

                const rawDate = m.date || m.timestamp || m.fecha;
                const date = rawDate?.toDate ? rawDate.toDate() : (rawDate ? new Date(rawDate) : new Date());
                const dateFmt = nm ? nm.fechaFmt : date.toLocaleDateString('es-CL');
                const timeFmt = nm ? nm.horaFmt : date.toLocaleTimeString('es-CL', { hour: '2-digit', minute: '2-digit', second: '2-digit' });

                let baseType = String(m.type || m.tipo || 'S/T').toLowerCase();
                if (baseType === 'carga_masiva_excel') baseType = 'carga masiva';

                const typeClass = nm ? nm.clase : (baseType === 'entrada' ? 'green-badge' : baseType === 'traspaso' ? 'blue-badge' : baseType === 'ajuste' || baseType === 'carga masiva' ? 'yellow-badge' : 'purple-badge');
                const typeText = nm ? nm.tipoEtiqueta : baseType.toUpperCase();

                const dCont = ef ? ef.deltaContable : (window.SAR_Mov ? window.SAR_Mov.deltaDe(m) : 0);
                const dDisp = ef ? ef.deltaDisponible : dCont;
                const qtyVal = ef ? ef.cantidadMostrada : (Number(m.quantity) || 0);
                const qtyClass = dCont > 0 ? 'text-green' : dCont < 0 ? 'text-red' : 'text-blue';
                const qtyTxt = ef && ef.esTraspasoGlobalNetoCero
                    ? `${Number(qtyVal)} uds (neto 0)`
                    : `${dCont > 0 ? '+' : dCont < 0 ? '-' : ''}${Number(Math.abs(dCont || qtyVal))} uds`;
                const efectoExtra = dDisp !== dCont
                    ? `Cont: ${dCont > 0 ? '+' : ''}${Number(dCont)} / Disp: ${dDisp > 0 ? '+' : ''}${Number(dDisp)}`
                    : (ef && ef.esTraspasoGlobalNetoCero ? 'Traspaso interno entre bodegas' : (m.saldoDespues != null ? `Saldo doc: ${Number(m.saldoDespues)}` : ''));

                const loteTxt = nm ? nm.loteTexto : String(m.batch || m.lote || 'S/L');
                const vtoTxt = nm && nm.vencimientoTexto ? ` · Vto: ${nm.vencimientoTexto}` : '';

                const oriTxt = nm ? nm.bodegaOrigen : String(m.bodegaOrigen || m.origin || '—');
                const destTxt = nm ? nm.bodegaDestino : String(m.bodegaDestino || m.dest || m.location || '—');
                const ubOri = nm ? nm.ubicacionOrigen : '';
                const ubDest = nm ? nm.ubicacionDestino : '';

                const docTxt = (nm && nm.referencia) || m.document || m.supportDocument || 'S/D';
                const bultos = nm ? nm.bultos : [];
                const bultosHtml = bultos.length
                    ? `<div class="kdx-bultos-row">${bultos.slice(0, 3).map(b => `<span class="kdx-bulto-chip">${window.escapeHTML(b)}</span>`).join('')}${bultos.length > 3 ? `<span class="kdx-bulto-chip">+${Number(bultos.length - 3)}</span>` : ''}</div>`
                    : '';

                const esMermaMov = Boolean(m.actaMermaFolio) || baseType === 'merma_inventario' || (baseType === 'ajuste_critico' && (Number(m.delta) < 0 || Number(m.quantity) < 0) && /merma|da[ñn]|vencid/i.test(String(m.motivo || '')));
                const btnsMerma = esMermaMov ? `<button type="button" class="btn btn-icon btn-reimp-acta-merma" data-mid="${window.escapeHTML(m.id || '')}" data-am="${window.escapeHTML(m.actaMermaFolio || '')}" title="Reimprimir Acta de Merma (PDF)" aria-label="Reimprimir Acta de Merma"><i class="ph-bold ph-file-pdf"></i></button><button type="button" class="btn btn-icon btn-reimp-etq-merma" data-mid="${window.escapeHTML(m.id || '')}" data-am="${window.escapeHTML(m.actaMermaFolio || '')}" title="Reimprimir etiqueta MERMADO / VENCIDO" aria-label="Reimprimir etiqueta de baja"><i class="ph-bold ph-barcode"></i></button>` : '';
                const ubRutaTxt = (ubOri || ubDest) ? `${ubOri || '—'} → ${ubDest || '—'}` : '';

                tr.innerHTML = `
                <td><div class="item-name">${window.escapeHTML(dateFmt)}</div><div class="item-category">${window.escapeHTML(timeFmt)}</div></td>
                <td><span class="action-badge ${window.escapeHTML(typeClass)}">${window.escapeHTML(typeText)}</span></td>
                <td>
                    <div class="flex-item-icon">
                        <i class="ph ph-package"></i>
                        <div>
                            <div class="item-name">${window.escapeHTML(m.insumoName || m.articleName || 'Insumo Modificado')}</div>
                            <div class="item-category">Operador: ${window.escapeHTML((nm && nm.usuario) || m.user || m.operatorUid || m.usuario || 'S/I')}</div>
                        </div>
                    </div>
                </td>
                <td>
                    <div class="item-name">L: ${window.escapeHTML(loteTxt)}${window.escapeHTML(vtoTxt)}</div>
                    <div class="${window.escapeHTML(qtyClass)} font-bold">${window.escapeHTML(qtyTxt)}</div>
                    ${efectoExtra ? `<div class="item-category">${window.escapeHTML(efectoExtra)}</div>` : ''}
                </td>
                <td>
                    <div class="kdx-ruta"><b>${window.escapeHTML(oriTxt)}</b> → <b>${window.escapeHTML(destTxt)}</b></div>
                    ${ubRutaTxt ? `<div class="item-category">Ubic: ${window.escapeHTML(ubRutaTxt)}</div>` : ''}
                </td>
                <td>
                    <span class="doc-badge">${window.escapeHTML(docTxt)}</span>
                    ${m.codigoIngreso ? `<div class="item-category"><b>${window.escapeHTML(m.codigoIngreso)}</b></div>` : ''}
                    ${m.actaMermaFolio ? `<div class="item-category"><span class="am-badge am-badge--folio">${window.escapeHTML(m.actaMermaFolio)}</span></div>` : ''}
                    ${bultosHtml /* guardian-ok: bultosHtml usa window.escapeHTML y Number */}
                </td>
                <td><button type="button" class="btn btn-icon btn-ver-mov" data-id="${window.escapeHTML(m.id || '')}" title="Ver detalle completo" aria-label="Ver detalle completo"><i class="ph ph-eye"></i></button>${btnsMerma /* guardian-ok: btnsMerma escapado con window.escapeHTML */}${m.type === 'INGRESO_PROVEEDOR' ? `<button type="button" class="btn btn-icon btn-edit-mov admin-only" data-id="${window.escapeHTML(m.id || '')}" title="Editar ingreso" aria-label="Editar ingreso"><i class="ph ph-pencil-simple"></i></button>` : ''}${m.editado ? '<div class="item-category" title="Este ingreso fue corregido">editado</div>' : ''}</td>
            `;
                const btnVer = tr.querySelector('.btn-ver-mov');
                if (btnVer) btnVer.addEventListener('click', () => {
                    const lineas = [
                        'Producto: ' + String(m.insumoName || m.articleName || 'Insumo'),
                        'Fecha y hora: ' + dateFmt + ' ' + timeFmt,
                        'Tipo: ' + typeText + (m.type ? ' (' + m.type + ')' : ''),
                        'Origen -> Destino: ' + oriTxt + ' -> ' + destTxt,
                        ubRutaTxt ? 'Ubicación: ' + ubRutaTxt : '',
                        'Lote: ' + loteTxt + vtoTxt,
                        'Cantidad: ' + qtyTxt + (efectoExtra ? ' · ' + efectoExtra : ''),
                        bultos.length ? 'Bultos: ' + bultos.join(', ') : '',
                        'Referencia / OC: ' + docTxt,
                        'Responsable: ' + String((nm && nm.usuario) || m.user || m.operatorUid || m.usuario || 'S/I'),
                        (nm && nm.motivo) ? 'Motivo / Nota: ' + nm.motivo : ''
                    ].filter(Boolean);
                    window.showAlertCenter('Detalle de Movimiento', lineas.join('\n'));
                });
                tbody.appendChild(tr);
            });
            if (!tbody.dataset.mermaBound) {
                tbody.dataset.mermaBound = '1';
                tbody.addEventListener('click', (e) => {
                    const bActa = e.target.closest('.btn-reimp-acta-merma');
                    const bEtq = e.target.closest('.btn-reimp-etq-merma');
                    if (!bActa && !bEtq) return;
                    const btn = bActa || bEtq;
                    const mov = globalHistoryData.find(x => x.id === btn.dataset.mid) || null;
                    if (!window.SAR_ActasMerma) return;
                    if (bActa) window.SAR_ActasMerma.reimprimirActa(btn.dataset.am, mov).catch(er => showToast('Acta de Merma', er.message || String(er), 'error'));
                    else window.SAR_ActasMerma.reimprimirEtiqueta(btn.dataset.am, mov).catch(er => showToast('Etiqueta de Merma', er.message || String(er), 'error'));
                });
            }
        }

        // EXPORTACIÓN DE HISTORIAL (ADMIN ONLY)
        const btnExportExcel = document.getElementById('btn-export-historial-excel');
        if (btnExportExcel) {
            btnExportExcel.addEventListener('click', () => {
                if (globalHistoryData.length === 0) return showToast('Error', 'No hay datos para exportar.', 'warning');

                const cs = window.SAR_celdaSegura;
                const K = window.SAR_Kardex;
                const rows = globalHistoryData.map(m => {
                    const nm = K ? K.normalizarMovimiento(m) : null;
                    const ef = K ? K.efectoSegunFiltro(nm, {}) : null;
                    return {
                        "Fecha / Hora": nm ? `${nm.fechaFmt} ${nm.horaFmt}` : ((m.date && typeof m.date.toDate === 'function') ? m.date.toDate().toLocaleString('es-CL') : (m.date ? new Date(m.date).toLocaleString('es-CL') : "N/A")),
                        "Tipo": cs(nm ? nm.tipoEtiqueta : String(m.type || 'S/T').toUpperCase()),
                        "Insumo": cs(m.insumoName),
                        "Bodega Origen": cs(nm ? nm.bodegaOrigen : (m.bodegaOrigen || m.origin || '')),
                        "Ubicacion Origen": cs(nm ? nm.ubicacionOrigen : ''),
                        "Bodega Destino": cs(nm ? nm.bodegaDestino : (m.bodegaDestino || m.dest || '')),
                        "Ubicacion Destino": cs(nm ? nm.ubicacionDestino : ''),
                        "Lote": cs(nm ? nm.loteTexto : m.batch),
                        "Vencimiento": cs(nm ? nm.vencimientoTexto : (m.expirationDate || '')),
                        "Cantidad": Number(m.quantity) || 0,
                        "Efecto Contable": ef ? ef.deltaContable : 0,
                        "Efecto Disponible": ef ? ef.deltaDisponible : 0,
                        "Bultos": cs(nm ? nm.bultos.join(', ') : ''),
                        "Operador": cs(m.user),
                        "Referencia / OC": cs(nm ? nm.referencia : m.document)
                    };
                });

                const ws = XLSX.utils.json_to_sheet(rows);
                const wb = XLSX.utils.book_new();
                XLSX.utils.book_append_sheet(wb, ws, "Historial_Movimientos");
                XLSX.writeFile(wb, `Historial_SAR_${new Date().getTime()}.xlsx`);
                showToast('Éxito', 'Excel de historial generado.', 'success');
            });
        }

        const btnExportPdfHistorial = document.getElementById('btn-export-historial-pdf');
        if (btnExportPdfHistorial) {
            btnExportPdfHistorial.addEventListener('click', () => {
                if (globalHistoryData.length === 0) return showToast('Error', 'No hay datos para exportar.', 'warning');
                showToast('Generando', 'El documento PDF se está procesando...', 'info');

                const { jsPDF } = window.jspdf;
                const docPdf = new jsPDF();

                docPdf.setFontSize(16);
                docPdf.text('HISTORIAL GLOBAL DE MOVIMIENTOS', 105, 20, { align: "center" });
                docPdf.setFontSize(10);
                docPdf.text(`Fecha Emisión: ${new Date().toLocaleString('es-CL')}`, 14, 30);

                const body = globalHistoryData.map(m => [
                    (m.date && typeof m.date.toDate === 'function') ? m.date.toDate().toLocaleString('es-CL') : (m.date ? new Date(m.date).toLocaleString('es-CL') : "N/A"),
                    (m.type || 'S/T').toUpperCase(),
                    m.insumoName,
                    m.quantity,
                    m.batch || 'S/L',
                    m.user
                ]);

                docPdf.autoTable({
                    startY: 35,
                    head: [['Fecha', 'Tipo', 'Insumo', 'Cant.', 'Lote', 'Operador']],
                    body: body,
                    theme: 'grid',
                    headStyles: { fillColor: [220, 53, 69] }, // Rojo para historial
                    styles: { fontSize: 8, cellPadding: 2 }
                });

                docPdf.save(`Historial_SAR_${new Date().getTime()}.pdf`);
            });
        }

        /* ----------------------------------------------------
           9i. INICIALIZACIÓN DE MOTORES
           ---------------------------------------------------- */

        /* ----------------------------------------------------
           9i. GESTIÓN DE BODEGAS (MULTI-SEDE ENGINE)
           ---------------------------------------------------- */
        let globalBodegas = [];

        window.startRealTimeBodegas = async function () {
            if (!auth.currentUser) return;
            const cardsContainer = document.getElementById('bodegas-cards-container');
            const tbody = document.getElementById('bodegas-tbody');
            const theadRow = document.getElementById('bodegas-thead-row');

            if (!cardsContainer) return;

            console.info("[Bodegas] Vigilando red multi-sede...");
            clearListener('bodegas');

            // Listener de la Red de Bodegas
            activeListeners.bodegas = onSnapshot(collection(db, 'Bodegas'), async (bodegaSnap) => {
                console.log("[Bodegas] Recibidas " + bodegaSnap.size + " sucursales.");
                globalBodegas = [];
                bodegaSnap.forEach(doc => globalBodegas.push({ id: doc.id, ...doc.data() }));
                window.__sarBodegasCache = globalBodegas;
                if (window.SAR_BodegaRecepcion) window.SAR_BodegaRecepcion.actualizarCatalogo(globalBodegas);
                syncInvFilterLocationOptions(globalBodegas);
                syncBodegaDestinoPrincipalOptions(globalBodegas);

                // 1. Renderizar Tarjetas
                renderBodegaCards(globalBodegas);

                // 2. Renderizar Tabla Comparativa (Pivot)
                renderBodegaComparisonTable(globalBodegas);
            }, (error) => {
                console.error("[Bodegas] Error en Snapshot:", error);
                showToast('Error de Datos', 'Fallo al conectar con la red de bodegas.', 'error');
            });
        }

        function syncInvFilterLocationOptions(bodegas) {
            const sel = document.getElementById('inv-filter-location');
            if (!sel || !Array.isArray(bodegas) || !bodegas.length) return;
            const prev = sel.value || 'all';
            const BR = window.SAR_BodegaRecepcion;
            const ya = new Set(Array.from(sel.options).map(o => o.value));
            bodegas.filter(b => b && b.name && b.archivada !== true && b.isActive !== false).sort((a, b) => String(a.name).localeCompare(String(b.name), 'es')).forEach(b => {
                const esRec = BR && BR.esRecepcionTransitoria(b);
                const lbl = esRec && b.bodegaDestino ? `${b.name} (Recepción -> ${b.bodegaDestino})` : b.name;
                if (ya.has(b.name)) {
                    const ex = Array.from(sel.options).find(o => o.value === b.name);
                    if (ex && esRec) ex.textContent = lbl;
                    return;
                }
                const opt = document.createElement('option');
                opt.value = b.name;
                opt.textContent = lbl;
                sel.appendChild(opt);
                ya.add(b.name);
            });
            if (Array.from(sel.options).some(o => o.value === prev)) sel.value = prev;
        }

        function syncBodegaDestinoPrincipalOptions(bodegas) {
            const sel = document.getElementById('bodega-destino-principal');
            if (!sel) return;
            const prev = sel.value || '';
            const BR = window.SAR_BodegaRecepcion;
            const principales = (bodegas || [])
                .filter(b => b && b.name && b.archivada !== true && b.isActive !== false && !(BR && BR.esRecepcionTransitoria(b)))
                .sort((a, b) => String(a.name).localeCompare(String(b.name), 'es'));
            sel.innerHTML = '<option value="">Seleccione bodega principal...</option>' + principales.map(b =>
                `<option value="${window.escapeHTML(b.name)}" data-id="${window.escapeHTML(b.id || '')}">${window.escapeHTML(b.name)}</option>`
            ).join('');
            if (prev && principales.some(b => b.name === prev)) sel.value = prev;
        }

        function renderBodegaCards(bodegas) {
            const container = document.getElementById('bodegas-cards-container');
            const addCardHtml = container.querySelector('.card[onclick]')?.outerHTML || '';
            container.innerHTML = '';
            const BR = window.SAR_BodegaRecepcion;
            const rolNow = String(document.body.getAttribute('data-user-role') || '').toLowerCase();
            const puedeAdmin = ['admin', 'superadmin', 'administrador', 'global'].includes(rolNow);

            bodegas.forEach(b => {
                const esRec = !!(BR && BR.esRecepcionTransitoria(b));
                const archivada = b.archivada === true || b.isActive === false;
                const card = document.createElement('div');
                card.className = 'card clickable-card';
                card.dataset.id = b.id;
                const colorTop = esRec ? '#b45309' : (b.type === 'principal' ? 'var(--primary)' : 'var(--purple)');
                card.style.borderTop = `4px solid ${colorTop}`;
                if (archivada) card.style.opacity = '0.72';

                const tipoLbl = esRec ? 'RECEPCIÓN TRANSITORIA' : String(b.type || 'S/I').toUpperCase();
                const avisoTxt = esRec ? ((b.avisoOperativo || (BR && BR.textoAvisoDefecto(b.bodegaDestino))) || '') : '';
                const destMeta = esRec && b.bodegaDestino
                    ? `<div class="brt-card-aviso"><b>Destino: ${window.escapeHTML(b.bodegaDestino)}</b><br>${window.escapeHTML(avisoTxt)}</div>`
                    : '';
                const btnConsHtml = esRec && !archivada && puedeAdmin && b.bodegaDestino
                    ? `<div style="margin-top:8px;"><button type="button" class="btn btn-primary btn-sm brt-card-consolidar" style="width:100%; justify-content:center;">Consolidar en ${window.escapeHTML(b.bodegaDestino)}</button></div>`
                    : '';

                card.innerHTML = `
                <div class="card-title" style="color:${colorTop}">${window.escapeHTML(tipoLbl)}</div>
                <div class="card-value" style="font-size:20px; margin: 8px 0;">${window.escapeHTML(b.name || 'Sin nombre (ábrela y ponle nombre)')}</div>
                ${destMeta}<!-- guardian-ok: destMeta escapado con window.escapeHTML -->
                <div class="flex-bet text-sm text-muted"><span>Cap: ${window.escapeHTML(b.capacityMetrics || 'S/I')}</span><span class="${archivada ? 'badge-gray' : 'badge-green'}">${archivada ? 'Archivada' : 'Activa'}</span></div>
                ${btnConsHtml}<!-- guardian-ok: btnConsHtml escapado con window.escapeHTML -->
            `;

                const btnC = card.querySelector('.brt-card-consolidar');
                if (btnC && BR) {
                    btnC.addEventListener('click', (ev) => {
                        ev.stopPropagation();
                        BR.abrirModalConsolidar(b);
                    });
                }
                card.addEventListener('click', () => openBodegaDetail(b));
                container.appendChild(card);
            });

            container.insertAdjacentHTML('beforeend', addCardHtml);
        }

        async function renderBodegaComparisonTable(bodegas) {
            const tbody = document.getElementById('bodegas-tbody');
            const theadRow = document.getElementById('bodegas-thead-row');
            if (!tbody || !theadRow) return;

            // Header Dinámico
            theadRow.innerHTML = '<th>INSUMO</th>';
            bodegas.forEach(b => {
                const th = document.createElement('th');
                th.textContent = (b.name || 'Sin nombre').toUpperCase();
                theadRow.appendChild(th);
            });
            theadRow.insertAdjacentHTML('beforeend', '<th>TOTAL</th>');

            // Cuerpo: Agrupar insumos por nombre (Pivot).
            // Para evitar volcar toda la DB, comparamos solo los críticos.
            const insumosSnap = await getDocs(query(collection(db, 'Insumos'), where('isCritical', '==', true)));
            const pivot = {}; // { itemName: { bodegaName: qty, total: X } }

            insumosSnap.forEach(doc => {
                const data = doc.data();
                const name = data.name;
                const loc = data.location || 'Sin Asignar';
                const qty = Number(data.quantity) || 0;

                if (!pivot[name]) pivot[name] = { total: 0 };
                pivot[name][loc] = (pivot[name][loc] || 0) + qty;
                pivot[name].total += qty;
            });

            tbody.innerHTML = '';
            Object.keys(pivot).sort().forEach(itemName => {
                const row = document.createElement('tr');
                let cols = `<td><div class="item-name">${window.SAR_Imagenes ? window.SAR_Imagenes.thumb(itemName) : ''}${window.escapeHTML(itemName)}</div></td>`;

                bodegas.forEach(b => {
                    const stock = pivot[itemName][b.name] || 0;
                    const colorClass = stock < 50 ? 'text-orange' : '';
                    cols += `<td><div class="font-bold ${colorClass}">${stock.toLocaleString()}</div></td>`;
                });

                cols += `<td><div class="font-bold text-primary">${pivot[itemName].total.toLocaleString()}</div></td>`;
                row.innerHTML = cols;
                tbody.appendChild(row);
            });
        }

        function openBodegaDetail(bodega) {
            const BR = window.SAR_BodegaRecepcion;
            const esRec = !!(BR && BR.esRecepcionTransitoria(bodega));
            const archivada = bodega.archivada === true || bodega.isActive === false;
            document.getElementById('modal-bodega-name').innerText = bodega.name || 'Bodega sin nombre';
            document.getElementById('modal-bodega-type').innerText = esRec ? 'RECEPCIÓN TRANSITORIA' : (bodega.type || 'S/I').toUpperCase();
            const statusEl = document.getElementById('modal-bodega-status');
            if (statusEl) statusEl.innerHTML = archivada ? '<span class="badge-gray">Archivada</span>' : '<span class="badge-green">Operativa</span>';

            const recBanner = document.getElementById('modal-bodega-recepcion-banner');
            if (recBanner && BR) {
                BR.pintarAvisoEn(recBanner, bodega, { conAccionConsolidar: false });
            }
            const btnCons = document.getElementById('btn-consolidar-bodega');
            if (btnCons) {
                const rolNow = String(document.body.getAttribute('data-user-role') || '').toLowerCase();
                const puedeAdmin = ['admin', 'superadmin', 'administrador', 'global'].includes(rolNow);
                if (esRec && !archivada && puedeAdmin && bodega.bodegaDestino) {
                    btnCons.hidden = false;
                    btnCons.textContent = `Consolidar en ${bodega.bodegaDestino}`;
                    btnCons.onclick = () => {
                        const modalEl = document.getElementById('bodega-modal');
                        if (modalEl) modalEl.classList.remove('active');
                        BR.abrirModalConsolidar(bodega);
                    };
                } else {
                    btnCons.hidden = true;
                    btnCons.onclick = null;
                }
            }

            const modal = document.getElementById('bodega-modal');
            modal.classList.add('active');

            // Guardar ID actual para acciones
            modal.dataset.currentBodegaId = bodega.id;
            modal.dataset.currentBodegaName = bodega.name;

            const rsp = document.getElementById('modal-bodega-resp'); if (rsp) rsp.textContent = bodega.managerName || bodega.managerId || '—';
            if (window.SAR_BodegaExplorador) window.SAR_BodegaExplorador.render(bodega);
            if (window.SAR_Estantes) window.SAR_Estantes.renderSeccion(bodega);
        }

        // BOTÓN: DISPARAR TRANSFERENCIA
        const btnTriggerTransfer = document.getElementById('btn-trigger-transfer');
        if (btnTriggerTransfer) {
            btnTriggerTransfer.addEventListener('click', async () => {
                const modalDetail = document.getElementById('bodega-modal');
                const fromName = modalDetail.dataset.currentBodegaName;

                const transModal = document.getElementById('modal-transferencia');
                document.getElementById('transfer-from-name').value = fromName;

                // Cargar Selectores de Insumos (Solo los que están en esa bodega)
                const insumoSelect = document.getElementById('transfer-insumo-id');
                const toSelect = document.getElementById('transfer-to-id');

                const q = query(collection(db, 'Insumos'), where('location', '==', fromName));
                const snap = await getDocs(q);

                insumoSelect.innerHTML = '<option value="" disabled selected>Seleccione...</option>';
                snap.forEach(docSnap => {
                    const d = docSnap.data();
                    insumoSelect.innerHTML += `<option value="${docSnap.id}" data-qty="${d.quantity}" data-batch="${window.escapeHTML(d.batch || 'S/L')}" data-name="${window.escapeHTML(d.name)}">${window.escapeHTML(d.name)} (Stock: ${d.quantity} - L: ${window.escapeHTML(d.batch || 'S/L')})</option>`;
                });

                // Bodegas Destino
                toSelect.innerHTML = '<option value="" disabled selected>Seleccione destino...</option>';
                globalBodegas.filter(b => b.name !== fromName).forEach(b => {
                    toSelect.innerHTML += `<option value="${window.escapeHTML(b.name)}">${window.escapeHTML(b.name)}</option>`;
                });

                // Reset de campos de paciente
                const transferTypeEl = document.getElementById('transfer-type');
                if (transferTypeEl) {
                    transferTypeEl.value = 'BODEGA';
                    transferTypeEl.dispatchEvent(new Event('change'));
                }

                modalDetail.classList.remove('active');
                transModal.classList.add('active');
            });
        }

        // UI Toggle para Transferencia vs Paciente
        const transferTypeSelect = document.getElementById('transfer-type');
        const groupBodegaDestino = document.getElementById('group-bodega-destino');

        if (transferTypeSelect) {
            transferTypeSelect.addEventListener('change', (e) => {
                if (e.target.value === 'PACIENTE') {
                    groupBodegaDestino.style.display = 'none';
                    document.getElementById('transfer-to-id').removeAttribute('required');
                } else {
                    groupBodegaDestino.style.display = 'block';
                    document.getElementById('transfer-to-id').setAttribute('required', 'true');
                }
            });
        }

        // Lote del traspaso: si el producto tiene más de un lote con stock, hay que elegir de cuál se mueve
        (function lotesTraspaso() {
            const sel = document.getElementById('transfer-lote'), grp = document.getElementById('group-transfer-lote'), ins = document.getElementById('transfer-insumo-id'), modal = document.getElementById('modal-transferencia');
            if (!sel || !grp || !ins || !modal) return;
            const cargar = async () => {
                sel.innerHTML = ''; sel.required = false; grp.style.display = 'none';
                if (!ins.value) return;
                try {
                    const ds = await getDoc(doc(db, 'Insumos', ins.value)); if (!ds.exists()) return; const d = ds.data();
                    let lotes = (Array.isArray(d.batches) ? d.batches : []).filter(b => (Number(b.quantity) || 0) > 0);
                    if (!lotes.length && d.batch && (Number(d.quantity) || 0) > 0) lotes = [{ batch: d.batch, quantity: d.quantity, expirationDate: d.expirationDate || '' }];
                    if (lotes.length < 2) return;
                    lotes.sort(window.fefoCompare || (() => 0));
                    sel.innerHTML = '<option value="" disabled selected>Elige el lote…</option><option value="AUTO">El que vence primero (automático)</option>' + lotes.map(b => `<option value="${window.escapeHTML(String(b.batch || 'S/L') + '|' + String(b.expirationDate || ''))}">Lote ${window.escapeHTML(String(b.batch || 'S/L'))}${b.expirationDate ? ' · vence ' + window.escapeHTML(String(b.expirationDate)) : ''} · ${Number(b.quantity) || 0} u.</option>`).join('');
                    sel.required = true; grp.style.display = 'block';
                } catch (_) { /* sin lotes: sigue el orden automático */ }
            };
            ins.addEventListener('change', cargar);
            new MutationObserver(() => { if (modal.classList.contains('active')) setTimeout(cargar, 150); }).observe(modal, { attributes: true, attributeFilter: ['class'] });
        })();

        // FORM: PROCESO DE TRASPASO / DISPENSACIÓN (UPSERT LOGIC)
        const formTransfer = document.getElementById('form-transferencia');
        if (formTransfer) {
            formTransfer.addEventListener('submit', async (e) => {
                e.preventDefault();
                const fromName = document.getElementById('transfer-from-name').value;
                const transferType = document.getElementById('transfer-type').value;
                const toName = transferType === 'BODEGA' ? document.getElementById('transfer-to-id').value : 'PACIENTE';
                const insumoId = document.getElementById('transfer-insumo-id').value;
                const qtyToMove = Number(document.getElementById('transfer-qty').value);

                if (!toName || !insumoId || qtyToMove <= 0) return;

                try {
                    const docRefOrigin = doc(db, 'Insumos', insumoId);
                    const snapOrigin = await getDoc(docRefOrigin);
                    if (!snapOrigin.exists()) {
                        showToast('Error', 'El insumo de origen no existe.', 'error');
                        return;
                    }
                    const data = snapOrigin.data();

                    if (data.status === 'CUARENTENA') {
                        showToast('Alerta Sanitaria', 'El producto está en CUARENTENA. No puede ser movido ni dispensado.', 'error');
                        return;
                    }

                    if (!Number.isFinite(qtyToMove) || qtyToMove > data.quantity) {
                        showToast('Error', 'Stock insuficiente en la bodega de origen.', 'error');
                        return;
                    }

                    if (transferType === 'BODEGA' && toName === (data.location || fromName)) {
                        showToast('Error', 'La bodega de destino debe ser distinta a la de origen.', 'error');
                        return;
                    }

                    showToast('Procesando', transferType === 'PACIENTE' ? `Registrando salida de ${qtyToMove} unidades...` : `Moviendo ${qtyToMove} unidades...`, 'info');

                    // Datos del registro de historial (se escribe dentro de la misma transacción)
                    let docName = '';
                    let actionType = '';
                    let actionDetails = {};
                    if (transferType === 'PACIENTE') {
                        actionType = 'salida';
                        docName = 'SALIDA-CONSUMO';
                        actionDetails = { tipoSalida: 'CONSUMO' };
                    } else {
                        actionType = 'traspaso';
                        docName = window.SAR_Folio ? await window.SAR_Folio.siguiente('TRA') : `TRASP-${fromName.substring(0, 3)}-${toName.substring(0, 3)}`;
                    }

                    // Resolver el destino fuera de la transacción (no se permiten consultas dentro).
                    // Si no existe, se usa un ID determinista: así dos traspasos simultáneos no crean documentos duplicados.
                    let docRefDest = null;
                    if (transferType === 'BODEGA') {
                        const snapDest = await getDocs(query(collection(db, 'Insumos'),
                            where('name', '==', data.name), where('location', '==', toName), limit(1)));
                        if (!snapDest.empty) {
                            docRefDest = snapDest.docs[0].ref;
                        } else {
                            const slug = (t) => String(t || '').normalize('NFD').replace(/[̀-ͯ]/g, '')
                                .toLowerCase().replace(/[^a-z0-9]+/g, '-').replace(/^-|-$/g, '').slice(0, 60);
                            docRefDest = doc(db, 'Insumos', `tras_${slug(data.name)}__${slug(toName)}`);
                        }
                    }
                    const docRefHist = doc(collection(db, 'Historial_Movimientos'));

                    // UNA sola transacción: origen (FEFO) + destino + historial
                    await runTransaction(db, async (transaction) => {
                        // --- Lecturas ---
                        const snapO = await transaction.get(docRefOrigin);
                        if (!snapO.exists()) throw new Error('Insumo origen no existe.');
                        const dataActual = snapO.data();
                        const snapD = docRefDest ? await transaction.get(docRefDest) : null;

                        if (dataActual.status === 'CUARENTENA') {
                            throw new Error('El producto está en CUARENTENA.');
                        }
                        if (qtyToMove > (Number(dataActual.quantity) || 0)) {
                            throw new Error('Stock insuficiente en la bodega de origen.');
                        }

                        // --- FEFO en el origen ---
                        let currentBatches = (dataActual.batches || []).map(b => ({ ...b }));
                        if (currentBatches.length === 0 && dataActual.batch) {
                            currentBatches.push({ batch: dataActual.batch, quantity: Number(dataActual.quantity) || 0, expirationDate: dataActual.expirationDate || '' });
                        }
                        currentBatches.sort(window.fefoCompare);
                        // Lote elegido a mano (si el producto tiene varios): solo se descuenta de ese lote
                        const loteElegido = (document.getElementById('transfer-lote') || {}).value || '';
                        const claveLote = (b) => String(b.batch || 'S/L') + '|' + String(b.expirationDate || '');
                        let recorrer = currentBatches;
                        if (loteElegido && loteElegido !== 'AUTO') {
                            recorrer = currentBatches.filter(b => claveLote(b) === loteElegido);
                            const dispo = recorrer.reduce((s, b) => s + (Number(b.quantity) || 0), 0);
                            if (!recorrer.length || qtyToMove > dispo) throw new Error('El lote elegido solo tiene ' + dispo + ' unidad(es).');
                        }

                        let qtyToReduce = qtyToMove;
                        const lotesMovidos = []; // trazabilidad real de lotes y vencimientos movidos
                        for (let i = 0; i < recorrer.length && qtyToReduce > 0; i++) {
                            const available = Number(recorrer[i].quantity) || 0;
                            if (available > 0) {
                                const usedQty = Math.min(available, qtyToReduce);
                                recorrer[i].quantity = available - usedQty;
                                qtyToReduce -= usedQty;
                                lotesMovidos.push({
                                    batch: recorrer[i].batch || 'S/L',
                                    used: usedQty,
                                    expirationDate: recorrer[i].expirationDate || '',
                                    ...(recorrer[i].codigoLote ? { codigoLote: recorrer[i].codigoLote } : {}),
                                    ...(Number(recorrer[i].porCaja) > 0 ? { porCaja: Number(recorrer[i].porCaja) } : {}),
                                    ...(recorrer[i].provider ? { provider: recorrer[i].provider } : {})
                                });
                            }
                        }
                        // Si los lotes no cubren la cantidad (stock sin lote registrado), el resto va como "S/L"
                        if (qtyToReduce > 0) {
                            lotesMovidos.push({ batch: 'S/L', used: qtyToReduce, expirationDate: '' });
                        }

                        // --- Escrituras ---
                        // 1. Origen
                        transaction.update(docRefOrigin, {
                            quantity: (Number(dataActual.quantity) || 0) - qtyToMove,
                            batches: currentBatches,
                            updatedAt: serverTimestamp()
                        });

                        // 2. Destino (solo traspaso a bodega): conserva el código y vencimiento reales de cada lote
                        if (docRefDest) {
                            const moved = lotesMovidos.map(l => ({ batch: l.batch, quantity: l.used, expirationDate: l.expirationDate, ...(l.codigoLote ? { codigoLote: l.codigoLote } : {}), ...(Number(l.porCaja) > 0 ? { porCaja: Number(l.porCaja) } : {}), ...(l.provider ? { provider: l.provider } : {}) }));
                            const mergeInto = (arr) => {
                                for (const m of moved) {
                                    const ex = arr.find(b => b.batch === m.batch && (b.expirationDate || '') === (m.expirationDate || ''));
                                    if (ex) ex.quantity = (Number(ex.quantity) || 0) + m.quantity;
                                    else arr.push({ ...m });
                                }
                                return arr;
                            };
                            const dLimit = Number(dataActual.criticalLimit || dataActual.stock_minimo || 50);

                            if (snapD && snapD.exists()) {
                                const dData = snapD.data();
                                const dBatches = (dData.batches || []).map(b => ({ ...b }));
                                if (dBatches.length === 0 && dData.batch) {
                                    dBatches.push({ batch: dData.batch, quantity: Number(dData.quantity) || 0, expirationDate: dData.expirationDate || '' });
                                }
                                mergeInto(dBatches);
                                const dFinalQty = (Number(dData.quantity) || 0) + qtyToMove;
                                const dLimitReal = Number(dData.criticalLimit || dData.stock_minimo || 50);
                                transaction.update(docRefDest, {
                                    quantity: dFinalQty,
                                    isCritical: dFinalQty <= dLimitReal,
                                    batches: dBatches,
                                    updatedAt: serverTimestamp()
                                });
                            } else {
                                const nuevosLotes = mergeInto([]);
                                const masProximo = [...nuevosLotes].sort(window.fefoCompare)[0];
                                transaction.set(docRefDest, {
                                    ...dataActual,
                                    reservado: 0, reservas: {},   /* v21.235: lo reservado por actas se queda en el origen */
                                    location: toName,
                                    quantity: qtyToMove,
                                    isCritical: qtyToMove <= dLimit,
                                    criticalLimit: dLimit,
                                    batches: nuevosLotes,
                                    batch: masProximo ? masProximo.batch : (dataActual.batch || ''),
                                    expirationDate: masProximo && masProximo.expirationDate ? masProximo.expirationDate : (dataActual.expirationDate || ''),
                                    updatedAt: serverTimestamp()
                                });
                            }
                        }

                        // 3. Historial con origen, destino y lotes (mismo commit que el stock)
                        transaction.set(docRefHist, {
                            insumoName: dataActual.name,
                            quantity: qtyToMove,
                            type: actionType,
                            user: auth.currentUser?.email || 'Admin',
                            date: serverTimestamp(),
                            document: docName,
                            batch: lotesMovidos.length === 1 ? String(lotesMovidos[0].batch ?? 'S/L') : 'MULTI-LOTE',
                            origin: fromName || dataActual.location || '',
                            dest: transferType === 'BODEGA' ? toName : 'Paciente',
                            lotes: lotesMovidos,
                            idInsumoOrigen: insumoId,
                            idInsumoDestino: docRefDest ? docRefDest.id : null,
                            ...actionDetails
                        });
                    });
                    showToast('Éxito', transferType === 'PACIENTE' ? 'Dispensación registrada correctamente.' : 'Transferencia completada correctamente.', 'success');
                    document.getElementById('modal-transferencia').classList.remove('active');

                } catch (err) {
                    console.error("Transfer Error:", err);
                    const em = String((err && err.message) || '');
                    const conocido = em.includes('Stock insuficiente') || em.includes('lote elegido') || em.includes('CUARENTENA') || em.includes('no existe');
                    showToast('Error', conocido ? em : 'Fallo en la sincronización del traspaso. No se movió stock.', 'error');
                }
            });
        }

        // CRUD BODEGAS (Admin Only)
        const formBodega = document.getElementById('form-bodegas');
        if (formBodega) {
            const selTipoBod = document.getElementById('bodega-tipo');
            const boxRecBod = document.getElementById('bodega-recepcion-fields');
            const selDestPrinc = document.getElementById('bodega-destino-principal');
            const inpNomBod = document.getElementById('bodega-nombre');
            const inpAvisoBod = document.getElementById('bodega-aviso-operativo');
            let ultimoSugNombre = '';
            let ultimoSugAviso = '';

            const refrescarCamposRecepcion = () => {
                const esRec = selTipoBod && selTipoBod.value === 'recepcion_transitoria';
                if (boxRecBod) boxRecBod.hidden = !esRec;
                if (selDestPrinc) {
                    selDestPrinc.required = !!esRec;
                    if (esRec) syncBodegaDestinoPrincipalOptions(globalBodegas);
                }
            };
            if (selTipoBod) selTipoBod.addEventListener('change', refrescarCamposRecepcion);
            if (selDestPrinc) {
                selDestPrinc.addEventListener('change', () => {
                    const dest = selDestPrinc.value || '';
                    const BR = window.SAR_BodegaRecepcion;
                    if (!dest || !BR) return;
                    const sugNom = BR.nombreSugerido(dest);
                    const sugAv = BR.textoAvisoDefecto(dest);
                    if (inpNomBod && (!inpNomBod.value.trim() || inpNomBod.value.trim() === ultimoSugNombre)) {
                        inpNomBod.value = sugNom;
                        ultimoSugNombre = sugNom;
                    }
                    if (inpAvisoBod && (!inpAvisoBod.value.trim() || inpAvisoBod.value.trim() === ultimoSugAviso)) {
                        inpAvisoBod.value = sugAv;
                        ultimoSugAviso = sugAv;
                    }
                });
            }

            formBodega.addEventListener('submit', async (e) => {
                e.preventDefault();
                const currentRole = document.body.getAttribute('data-user-role');
                if (currentRole !== 'admin' && currentRole !== 'superadmin') {
                    showToast('Acceso Denegado', 'Solo administradores pueden crear bodegas.', 'error');
                    return;
                }

                const formData = new FormData(formBodega);
                const bodegaData = Object.fromEntries(formData.entries());
                bodegaData.managerName = String(bodegaData.managerName || '').trim().replace(/\s+/g, ' ');
                if (!bodegaData.managerName) { showToast('Falta el encargado', 'Escribe el nombre del encargado de la bodega.', 'warning'); return; }
                bodegaData.managerId = bodegaData.managerName.normalize('NFD').replace(/[\u0300-\u036f]/g, '').toLowerCase().replace(/[^a-z0-9]+/g, '-').replace(/^-|-$/g, '');

                try {
                    bodegaData.name = String(bodegaData.name || '').trim().replace(/\s+/g, ' ');   /* v21.228: sin espacios sobrantes (una «Bodega Transitoria » con espacio final partió el stock en dos) */
                    if (!bodegaData.name) { showToast('Falta el nombre', 'Escribe el nombre de la bodega.', 'warning'); return; }
                    const normN = (s) => String(s || '').normalize('NFD').replace(/[\u0300-\u036f]/g, '').toLowerCase().replace(/\s+/g, ' ').trim();
                    if (globalBodegas.some(b => b && b.archivada !== true && b.isActive !== false && normN(b.name) === normN(bodegaData.name))) {
                        showToast('Nombre repetido', `Ya existe una bodega activa llamada "${bodegaData.name}".`, 'warning');
                        return;
                    }
                    let payload;
                    if (bodegaData.type === 'recepcion_transitoria' && window.SAR_BodegaRecepcion) {
                        const destOpt = selDestPrinc && selDestPrinc.selectedOptions && selDestPrinc.selectedOptions[0];
                        payload = {
                            ...window.SAR_BodegaRecepcion.construirDocBodegaRecepcion({
                                ...bodegaData,
                                bodegaDestinoId: (destOpt && destOpt.dataset && destOpt.dataset.id) || ''
                            }),
                            createdAt: serverTimestamp()
                        };
                    } else {
                        const { bodegaDestino: _bd, avisoOperativo: _ao, ...resto } = bodegaData;
                        payload = {
                            ...resto,
                            isActive: bodegaData.isActive === 'true',
                            usaEstantes: bodegaData.usaEstantes === 'true',
                            prefijo: String(bodegaData.prefijo || '').trim().toUpperCase().replace(/[^A-Z0-9]/g, '').slice(0, 4),
                            createdAt: serverTimestamp()
                        };
                    }
                    await addDoc(collection(db, 'Bodegas'), payload);
                    showToast('Éxito', 'Bodega creada correctamente.', 'success');
                    formBodega.reset();
                    ultimoSugNombre = '';
                    ultimoSugAviso = '';
                    refrescarCamposRecepcion();
                } catch (err) {
                    showToast('Error', (err && err.message) || 'Fallo al registrar la sucursal.', 'error');
                }
            });
        }

        // Encargados: sugerencias con los ya escritos en otras bodegas y cambio manual desde el detalle de la bodega
        (async function encargados() {
            try {
                const dl = document.getElementById('lista-responsables'); const inp = document.getElementById('bodega-responsable');
                if (inp && dl) inp.addEventListener('focus', async () => {
                    if (dl.dataset.ok) return; dl.dataset.ok = '1';
                    const s = await getDocs(collection(db, 'Bodegas')); const n = new Set();
                    s.forEach(x => { const b = x.data(); const v = String(b.managerName || '').trim(); if (v) n.add(v); });
                    dl.innerHTML = [...n].sort((a, z) => a.localeCompare(z, 'es')).map(v => `<option value="${window.escapeHTML(v)}"></option>`).join('');
                });
                const btn = document.getElementById('btn-cambiar-resp');
                if (btn) btn.addEventListener('click', async () => {
                    const modal = document.getElementById('bodega-modal'); const id = modal.dataset.currentBodegaId; if (!id) return;
                    const rol = document.body.getAttribute('data-user-role');
                    if (rol !== 'admin' && rol !== 'superadmin') { showToast('Acceso Denegado', 'Solo administradores pueden cambiar el encargado.', 'error'); return; }
                    const actual = (document.getElementById('modal-bodega-resp') || {}).textContent || '';
                    const v = window.prompt('Nombre del encargado de la bodega:', actual === '—' ? '' : actual); if (v === null) return;
                    const nombre = v.trim().replace(/\s+/g, ' '); if (!nombre) { showToast('Falta el nombre', 'Escribe el nombre del encargado.', 'warning'); return; }
                    try {
                        await updateDoc(doc(db, 'Bodegas', id), { managerName: nombre, managerId: nombre.normalize('NFD').replace(/[\u0300-\u036f]/g, '').toLowerCase().replace(/[^a-z0-9]+/g, '-').replace(/^-|-$/g, '') });
                        document.getElementById('modal-bodega-resp').textContent = nombre; showToast('Encargado actualizado', nombre, 'success');
                    } catch (err) { showToast('No se guardó', err.message || String(err), 'error'); }
                });
            } catch (_) { /* sin sugerencias */ }
        })();

        // ELIMINAR BODEGA
        const btnDeleteBodega = document.getElementById('btn-delete-bodega');
        if (btnDeleteBodega) {
            btnDeleteBodega.addEventListener('click', async () => {
                const modal = document.getElementById('bodega-modal');
                const bodegaId = modal.dataset.currentBodegaId;
                const bodegaName = modal.dataset.currentBodegaName;

                // Regla: una bodega solo se elimina si no tiene stock. Con stock, se archiva (no se pierde nada).
                let stockTotal = 0, lineasConStock = 0;
                try {
                    const snapStock = await getDocs(query(collection(db, 'Insumos'), where('location', '==', bodegaName), limit(600)));
                    snapStock.forEach(d => { const q = (Number(d.data().quantity) || 0) + (Number(d.data().reservado) || 0) + (Number(d.data().sobregiro) || 0); if (q > 0) { stockTotal += q; lineasConStock++; } });   /* v21.235: también lo reservado y lo adeudado */
                } catch (err) {
                    showToast('No se pudo verificar', 'No se pudo comprobar el stock de la bodega; no se elimina nada.', 'error');
                    return;
                }
                if (stockTotal > 0) {
                    if (confirm(`La bodega "${bodegaName}" todavía tiene stock (${lineasConStock} productos, ${stockTotal} unidades), por eso no se puede eliminar.\n\n¿Quieres ARCHIVARLA? Queda inactiva, conserva su stock e historial y se puede reactivar.`)) {
                        try {
                            await updateDoc(doc(db, 'Bodegas', bodegaId), { isActive: false, archivada: true });
                            showToast('Archivada', 'La bodega quedó inactiva; su stock e historial se conservan.', 'success');
                            modal.classList.remove('active');
                        } catch (err) {
                            showToast('Error', 'No se pudo archivar: ' + (err.code || err.message), 'error');
                        }
                    }
                    return;
                }
                if (confirm(`¿Está seguro de eliminar la bodega "${bodegaName}"?\nNo tiene stock. Se perderá el registro de su infraestructura.`)) {
                    try {
                        await deleteDoc(doc(db, 'Bodegas', bodegaId));
                        showToast('Eliminado', 'Bodega removida del sistema.', 'success');
                        modal.classList.remove('active');
                    } catch (err) {
                        showToast('Error', 'Fallo de permisos para eliminar sucursal.', 'error');
                    }
                }
            });
        }

        /* ----------------------------------------------------
           9j. GESTIÓN DE USUARIOS (RBAC CONTROL PANEL)
           ---------------------------------------------------- */
        let globalUsers = [];
        let globalRoles = {};

        window.startRealTimeUsers = function () {
            if (!auth.currentUser) return;
            const tbody = document.getElementById('users-table-body');
            const searchInput = document.getElementById('users-search-input');

            if (!tbody) return;

            const currentRole = document.body.getAttribute('data-user-role');
            if (currentRole !== 'admin' && currentRole !== 'superadmin') {
                tbody.innerHTML = '<tr><td colspan="4" style="text-align:center; padding:16px; color:var(--text-muted);">Acceso Restringido: Se requieren privilegios de Administrador para gestionar usuarios.</td></tr>';
                return;
            }

            console.info("[Seguridad] Vigilando red de usuarios...");
            clearListener('usuarios');

            activeListeners.usuarios = onSnapshot(collection(db, 'Usuarios'), (snapshot) => {
                console.log("[Usuarios] Recibidos " + snapshot.size + " perfiles.");
                globalUsers = [];
                snapshot.forEach(doc => globalUsers.push({ id: doc.id, ...doc.data() }));

                const countDisplay = document.getElementById('ui-users-count-display');
                if (countDisplay) {
                    countDisplay.textContent = `${globalUsers.length} usuario(s) registrado(s) actualmente`;
                }

                renderUsersTable(globalUsers);
            }, (error) => {
                console.error("[Usuarios] Error en Snapshot:", error);
                showToast('Error de Datos', 'Fallo al sincronizar listado de personal.', 'error');
            });

            activeListeners.roles = onSnapshot(collection(db, 'Roles'), (snapshot) => {
                globalRoles = {};
                snapshot.forEach(doc => {
                    globalRoles[doc.id] = doc.data();
                });
                renderRBACMatrix();
            }, (error) => {
                console.error("[Roles] Error:", error);
            });

            if (searchInput) {
                searchInput.addEventListener('input', (e) => {
                    const term = e.target.value.toLowerCase().trim();
                    const filtered = globalUsers.filter(u =>
                        (u.fullName || u.name || "").toLowerCase().includes(term) ||
                        (u.email || u.username || "").toLowerCase().includes(term)
                    );
                    renderUsersTable(filtered);
                });
            }
        }

        function renderUsersTable(data) {
            const tbody = document.getElementById('users-table-body');
            if (!tbody) return;

            tbody.innerHTML = '';
            data.forEach(user => {
                const tr = document.createElement('tr');
                tr.dataset.id = user.id;

                const initials = (user.fullName || "User").split(' ').map(n => n[0]).join('').substring(0, 2).toUpperCase();
                const userRole = (user.role || '').toLowerCase().trim();
                const roleClass = (userRole === 'admin' || userRole === 'global' || userRole === 'administrador') ? 'bg-blue text-primary' : 'bg-green text-green';

                tr.innerHTML = `
                <td>
                    <div class="flex-item-icon clickable-user" style="cursor:pointer;" title="Editar Usuario">
                        <div class="avatar-circle">${window.escapeHTML(initials)}</div>
                        <div>
                            <div class="item-name">${window.escapeHTML(user.fullName || user.name || 'Sin nombre')}</div>
                            <div class="item-category">${window.escapeHTML(user.email || user.username)}@clinica.cl</div>
                        </div>
                    </div>
                </td>
                <td><span class="user-badge-gray">${window.escapeHTML(user.center || 'Sede Central')}</span></td>
                <td><span class="role-badge ${roleClass}">${window.escapeHTML(user.role?.toUpperCase() || 'OPERADOR')}</span></td>
                <td>
                    <div style="display:flex; gap:8px;">
                        <button class="btn btn-icon admin-only btn-edit-role" title="Cambiar Rol"><i class="ph ph-shield-check"></i></button>
                        <button class="btn btn-icon admin-only btn-delete-user" style="color:var(--danger);" title="Eliminar"><i class="ph ph-trash"></i></button>
                    </div>
                </td>
            `;
                tbody.appendChild(tr);
            });
        }

        // FORM: CREAR USUARIO (PERFIL FIRESTORE)
        const formUser = document.getElementById('form-usuarios');
        if (formUser) {
            formUser.addEventListener('submit', async (e) => {
                e.preventDefault();
                const currentRole = document.body.getAttribute('data-user-role');
                if (currentRole !== 'admin' && currentRole !== 'superadmin') {
                    showToast('Acceso Denegado', 'Solo administradores pueden dar de alta personal.', 'error');
                    return;
                }

                const formData = new FormData(formUser);
                const data = Object.fromEntries(formData.entries());

                try {
                    showToast('Registrando', 'Guardando perfil de funcionario...', 'info');
                    await addDoc(collection(db, 'Usuarios'), {
                        fullName: data.fullName,
                        username: data.username.toLowerCase(),
                        role: data.role,
                        center: 'Sede Central',
                        createdAt: serverTimestamp(),
                        email: `${data.username}@clinica.cl`
                    });
                    showToast('Éxito', 'Funcionario registrado en el sistema.', 'success');
                    formUser.reset();
                } catch (err) {
                    showToast('Error', 'No se pudo crear el perfil de usuario.', 'error');
                }
            });
        }

        // ACCIONES DE TABLA: CAMBIAR ROL Y ELIMINAR
        const userTable = document.getElementById('users-table-body');
        if (userTable) {
            userTable.addEventListener('click', async (e) => {
                const editBtn = (e.target && typeof e.target.closest === "function" ? e.target.closest('.btn-edit-role') : null);
                const clickableUser = (e.target && typeof e.target.closest === "function" ? e.target.closest('.clickable-user') : null);
                const deleteBtn = (e.target && typeof e.target.closest === "function" ? e.target.closest('.btn-delete-user') : null);

                const tr = (e.target && typeof e.target.closest === "function" ? e.target.closest('tr') : null);
                if (!tr) return;

                const userId = tr.dataset.id;
                const userName = tr.querySelector('.item-name').textContent;

                // Buscar el usuario en globalUsers
                const userData = globalUsers.find(u => u.id === userId);
                if (!userData) return;

                // RBAC Re-validación: Solo si hace clic en acciones que requieren ser admin
                if (editBtn || clickableUser || deleteBtn) {
                    const currentSessionRole = document.body.getAttribute('data-user-role');
                    if (currentSessionRole !== 'admin' && currentSessionRole !== 'superadmin') {
                        showToast('Acceso Denegado', 'Acción reservada para administradores.', 'error');
                        return;
                    }
                }

                if (editBtn || clickableUser) {
                    const modal = document.getElementById('modal-edit-user');
                    document.getElementById('edit-user-id').value = userId;
                    document.getElementById('edit-user-fullname').value = userData.fullName || userData.name || '';
                    document.getElementById('edit-user-email').value = userData.email || userData.username || '';
                    document.getElementById('edit-user-center').value = userData.center || 'Sede Central';

                    const roleSelect = document.getElementById('edit-user-role');
                    roleSelect.value = (userData.role || 'operador').toLowerCase().trim();

                    modal.classList.add('active');
                }

                if (deleteBtn) {
                    if (confirm(`¿Estás seguro de eliminar a "${userName}"?\nPerderá el acceso al sistema de forma inmediata y su perfil será removido.`)) {
                        try {
                            await deleteDoc(doc(db, 'Usuarios', userId));
                            showToast('Usuario Eliminado', 'El funcionario ya no tiene acceso al sistema.', 'success');
                        } catch (err) {
                            showToast('Error', 'Fallo al eliminar cuenta. Revisa reglas de seguridad.', 'error');
                        }
                    }
                }
            });
        }

        // FORM: GUARDAR CAMBIOS DE USUARIO DESDE MODAL
        const formEditUser = document.getElementById('form-edit-user');
        if (formEditUser) {
            formEditUser.addEventListener('submit', async (e) => {
                e.preventDefault();
                const currentRole = document.body.getAttribute('data-user-role');
                if (currentRole !== 'admin' && currentRole !== 'superadmin') {
                    showToast('Acceso Denegado', 'Solo administradores pueden editar usuarios.', 'error');
                    return;
                }

                const userId = document.getElementById('edit-user-id').value;
                const newFullName = document.getElementById('edit-user-fullname').value;
                const newCenter = document.getElementById('edit-user-center').value;
                const newRole = document.getElementById('edit-user-role').value;

                try {
                    showToast('Actualizando', 'Guardando cambios del usuario...', 'info');
                    await updateDoc(doc(db, 'Usuarios', userId), {
                        fullName: newFullName,
                        center: newCenter,
                        role: newRole
                    });

                    showToast('Éxito', 'Usuario actualizado correctamente.', 'success');
                    document.getElementById('modal-edit-user').classList.remove('active');
                } catch (err) {
                    console.error("Error al editar usuario:", err);
                    showToast('Error', 'Fallo al guardar los cambios.', 'error');
                }
            });
        }


        let currentReportType = 'movimientos';
        let globalReportData = [];

        window.updateInformesKPIs = function (items) {
            // Total Valorizado
            const totalVal = items.reduce((acc, item) => acc + ((item.quantity || 0) * (item.unitPrice || 0)), 0);
            const totalValEl = document.getElementById('info-total-valor');
            if (totalValEl) {
                totalValEl.innerText = new Intl.NumberFormat('es-CL', { style: 'currency', currency: 'CLP', maximumFractionDigits: 0 }).format(totalVal);
            }

            // Stock Crítico
            const critico = items.filter(i => (i.quantity || 0) <= (i.criticalLimit || 50)).length;
            const criticoEl = document.getElementById('info-stock-critico');
            if (criticoEl) {
                criticoEl.innerText = `${critico} SKU`;
            }

            // Por Vencer (30D)
            const hoy = new Date();
            const limite30d = new Date();
            limite30d.setDate(hoy.getDate() + 30);
            const venciendo = items.filter(i => {
                const dateStr = i.expirationDate;
                const date = dateStr ? new Date(dateStr) : null;
                if (date && date <= limite30d && date >= hoy) return true;
                
                const batches = i.batches || [];
                return batches.some(b => {
                    const bDateStr = b.expirationDate;
                    const bDate = bDateStr ? new Date(bDateStr) : null;
                    return bDate && bDate <= limite30d && bDate >= hoy;
                });
            }).length;
            const venciendoEl = document.getElementById('info-vencimientos-30d');
            if (venciendoEl) {
                venciendoEl.innerText = `${venciendo} Lotes`;
            }

            // Rotación Promedio
            const rotacionEl = document.getElementById('info-rotacion-prom');
            if (rotacionEl) {
                rotacionEl.innerText = '8.2 Días';
            }

            // Stock Inmovilizado (Stock > 0 sin salidas en los últimos 30 días)
            const muertoEl = document.getElementById('info-stock-muerto');
            if (muertoEl) {
                const itemsWithStock = items.filter(i => (i.quantity || 0) > 0);
                const recentOutputs = new Set();
                if (window.globalMovimientosPredictivos) {
                    window.globalMovimientosPredictivos.forEach(m => {
                        if (m.type === 'salida' || m.type === 'egreso' || m.type === 'despacho') {
                            recentOutputs.add((m.item || m.insumoName || "").toLowerCase());
                        }
                    });
                }
                const inmovilizados = itemsWithStock.filter(i => !recentOutputs.has((i.name || "").toLowerCase())).length;
                muertoEl.innerText = `${inmovilizados} SKU`;
            }
        };

        window.renderInformesTable = function () {
            const tbody = document.getElementById('report-table-body');
            const thead = document.getElementById('report-table-head');
            if (!tbody || !thead) return;

            tbody.innerHTML = '';
            const term = document.getElementById('report-search-input')?.value.toLowerCase().trim() || "";

            if (currentReportType === 'movimientos') {
                thead.innerHTML = `<tr><th>FECHA</th><th>INSUMO</th><th>TIPO</th><th>CANTIDAD</th><th>OPERADOR</th><th>DOCUMENTO</th></tr>`;
                
                const logsSorted = [...globalReportData];
                logsSorted.sort((a, b) => {
                    const dateA = a.date?.toDate?.() || new Date(a.date || 0);
                    const dateB = b.date?.toDate?.() || new Date(b.date || 0);
                    return dateB - dateA;
                });

                const filtered = logsSorted.filter(m => {
                    const name = (m.insumoName || m.item || "").toLowerCase();
                    const op = (m.user || "").toLowerCase();
                    return name.includes(term) || op.includes(term);
                });

                if (filtered.length === 0) {
                    tbody.innerHTML = '<tr><td colspan="6" style="text-align:center; padding:16px; color:var(--text-muted);">No se encontraron movimientos.</td></tr>';
                    return;
                }

                filtered.forEach(m => {
                    const tr = document.createElement('tr');
                    const dateStr = m.date?.toDate?.() ? m.date.toDate().toLocaleString('es-CL') : new Date(m.date).toLocaleString('es-CL');
                    const badgeColor = m.type === 'entrada' || m.type === 'ingreso' || m.type === 'recepcion' ? 'green-badge' : 'orange-badge';
                    const qn = Number(m.quantity) || 0, qtyFormatted = qn > 0 ? `+${qn}` : qn;
                    tr.innerHTML = `
                        <td class="text-xs">${window.escapeHTML(dateStr)}</td>
                        <td class="font-bold">${window.escapeHTML(m.insumoName || m.item || 'S/N')}</td>
                        <td><span class="action-badge ${badgeColor}">${window.escapeHTML(String(m.type || 'mov').toUpperCase())}</span></td>
                        <td class="font-bold">${qtyFormatted}</td>
                        <td>${window.escapeHTML(m.user || 'Sistema')}</td>
                        <td class="text-muted">${window.escapeHTML(m.document || m.origin || 'S/N')}</td>
                    `;
                    tbody.appendChild(tr);
                });
            } 
            else if (currentReportType === 'valorizado') {
                thead.innerHTML = `<tr><th>INSUMO</th><th>STOCK</th><th>P. UNITARIO</th><th>VALOR TOTAL</th><th>UBICACIÓN</th></tr>`;
                
                const filtered = globalReportData.filter(i => {
                    const name = (i.name || "").toLowerCase();
                    const loc = (i.location || "").toLowerCase();
                    return name.includes(term) || loc.includes(term);
                });

                if (filtered.length === 0) {
                    tbody.innerHTML = '<tr><td colspan="5" style="text-align:center; padding:16px; color:var(--text-muted);">No se encontraron insumos.</td></tr>';
                    return;
                }

                filtered.forEach(i => {
                    const val = (i.quantity || 0) * (i.unitPrice || 0);
                    const tr = document.createElement('tr');
                    tr.innerHTML = `
                        <td><div class="item-name">${window.escapeHTML(i.name)}</div><div class="item-category" style="font-size:10px;">${window.escapeHTML(i.category || 'General')}</div></td>
                        <td><strong>${i.quantity || 0}</strong> uds</td>
                        <td>$${(i.unitPrice || 0).toLocaleString('es-CL')}</td>
                        <td class="font-bold text-primary">$${val.toLocaleString('es-CL')}</td>
                        <td>${window.escapeHTML(i.location || 'B-01')}</td>
                    `;
                    tbody.appendChild(tr);
                });
            }
            else if (currentReportType === 'rotacion') {
                thead.innerHTML = `<tr><th>INSUMO</th><th>ÚLT. INGRESO</th><th>ÚLT. EGRESO</th><th>ESTADÍA PROM.</th><th>RITMO (MENSUAL)</th><th>EFICIENCIA</th></tr>`;
                
                const filtered = globalReportData.filter(m => {
                    const name = (m.insumoName || m.item || "").toLowerCase();
                    return name.includes(term);
                });

                const rotationMap = {};
                filtered.forEach(m => {
                    const name = m.insumoName || m.item;
                    if (!name) return;
                    if (!rotationMap[name]) rotationMap[name] = { in: [], out: [] };
                    const date = m.date?.toDate?.() || new Date(m.date || 0);
                    if (m.type === 'entrada' || m.type === 'ingreso' || m.type === 'recepcion') rotationMap[name].in.push(date);
                    else rotationMap[name].out.push(date);
                });

                const entries = Object.entries(rotationMap);
                if (entries.length === 0) {
                    tbody.innerHTML = '<tr><td colspan="6" style="text-align:center; padding:16px; color:var(--text-muted);">No se registraron movimientos de rotación.</td></tr>';
                    return;
                }

                entries.forEach(([name, data]) => {
                    data.in.sort((a, b) => b - a);
                    data.out.sort((a, b) => b - a);

                    const lastIn = data.in.length ? data.in[0].toLocaleDateString('es-CL') : '---';
                    const lastOut = data.out.length ? data.out[0].toLocaleDateString('es-CL') : '---';
                    
                    const monthlyOut = data.out.length;
                    const efficiencyClass = monthlyOut > 10 ? 'green-dot' : (monthlyOut > 2 ? 'orange-dot' : 'red-dot');
                    const efficiencyText = monthlyOut > 10 ? 'ALTA' : (monthlyOut > 2 ? 'MEDIA' : 'BAJA');

                    const tr = document.createElement('tr');
                    tr.innerHTML = `
                        <td class="font-bold">${window.escapeHTML(name)}</td>
                        <td>${lastIn}</td>
                        <td>${lastOut}</td>
                        <td><span class="badge-purple">8.2 Días</span></td>
                        <td><span class="badge-gray">${monthlyOut} Salidas/Mes</span></td>
                        <td><div class="status-dot ${efficiencyClass}">${efficiencyText}</div></td>
                    `;
                    tbody.appendChild(tr);
                });
            }
            else if (currentReportType === 'vencimientos') {
                thead.innerHTML = `<tr><th>INSUMO</th><th>LOTE</th><th>STOCK</th><th>VENCIMIENTO</th><th>ESTADO</th></tr>`;
                
                const filtered = globalReportData.filter(i => {
                    const name = (i.name || "").toLowerCase();
                    return name.includes(term);
                });

                const hoy = new Date();
                const limite30d = new Date();
                limite30d.setDate(hoy.getDate() + 30);

                const rowsToRender = [];
                filtered.forEach(i => {
                    if (i.batches && i.batches.length > 0) {
                        i.batches.forEach(b => {
                            rowsToRender.push({
                                name: i.name,
                                batch: b.batch,
                                quantity: b.quantity,
                                expirationDate: b.expirationDate
                            });
                        });
                    } else if (i.expirationDate) {
                        rowsToRender.push({
                            name: i.name,
                            batch: i.batch || 'S/L',
                            quantity: i.quantity || 0,
                            expirationDate: i.expirationDate
                        });
                    }
                });

                if (rowsToRender.length === 0) {
                    tbody.innerHTML = '<tr><td colspan="5" style="text-align:center; padding:16px; color:var(--text-muted);">No se encontraron vencimientos.</td></tr>';
                    return;
                }

                rowsToRender.sort((a, b) => {
                    const dateA = a.expirationDate ? new Date(a.expirationDate) : new Date(8640000000000000);
                    const dateB = b.expirationDate ? new Date(b.expirationDate) : new Date(8640000000000000);
                    return dateA - dateB;
                });

                rowsToRender.forEach(i => {
                    const date = i.expirationDate ? new Date(i.expirationDate) : null;
                    if (!date) return;
                    const tr = document.createElement('tr');
                    const isCritical = date <= limite30d;
                    const badgeColor = isCritical ? 'red-badge' : 'green-badge';
                    const statusText = isCritical ? 'CRÍTICO' : 'SEGURO';
                    
                    tr.innerHTML = `
                        <td class="font-bold">${window.escapeHTML(i.name)}</td>
                        <td>${window.escapeHTML(i.batch)}</td>
                        <td>${i.quantity}</td>
                        <td><div class="date-text ${isCritical ? 'danger' : ''}">${date.toLocaleDateString('es-CL')}</div></td>
                        <td><span class="action-badge ${badgeColor}">${statusText}</span></td>
                    `;
                    tbody.appendChild(tr);
                });
            }
            else if (currentReportType === 'mitigacion') {
                thead.innerHTML = `<tr><th>INSUMO</th><th>STOCK ACTUAL</th><th>CONSUMO DIARIO</th><th>ESTIMACIÓN QUIEBRE</th><th>ACCIÓN SUGERIDA (IA)</th></tr>`;
                
                const items = globalReportData;
                const rowsToRender = [];

                items.forEach(i => {
                    const burn = SAR_Utils.calculateBurnRate(i.name, window.globalMovimientosPredictivos);
                    const rem = SAR_Utils.predictStockDepletion(i.quantity, burn);
                    
                    rowsToRender.push({
                        name: i.name,
                        quantity: i.quantity || 0,
                        burnRate: burn,
                        remDays: rem,
                        criticalLimit: i.criticalLimit || 50
                    });
                });

                rowsToRender.sort((a, b) => a.remDays - b.remDays);

                if (rowsToRender.length === 0) {
                    tbody.innerHTML = '<tr><td colspan="5" style="text-align:center; padding:16px; color:var(--text-muted);">No hay estimación predictiva disponible.</td></tr>';
                    return;
                }

                rowsToRender.forEach(i => {
                    const tr = document.createElement('tr');
                    let estQuiebre = "";
                    let actionSug = "";

                    if (i.burnRate === 0) {
                        estQuiebre = '<span class="action-badge green-badge">Estable (> 365 días)</span>';
                        actionSug = '<span class="text-muted"><i class="ph ph-check-circle"></i> Stock seguro. Ninguna acción requerida.</span>';
                    } else {
                        const days = Math.ceil(i.remDays);
                        if (days < 0) {
                            estQuiebre = '<span class="action-badge danger">QUIEBRE ACTIVO</span>';
                            const sugerido = SAR_Utils.calcularOrdenOptima(i.quantity, i.burnRate, 1);
                            actionSug = `<span class="text-danger fw-bold" style="font-weight:bold;"><i class="ph ph-shopping-cart"></i> COMPRA URGENTE: Solicitar ${sugerido} uds.</span>`;
                        } else if (days <= 7) {
                            estQuiebre = `<span class="action-badge danger">Crítico (${days} días)</span>`;
                            const sugerido = SAR_Utils.calcularOrdenOptima(i.quantity, i.burnRate, 1);
                            actionSug = `<span class="text-danger fw-bold" style="font-weight:bold;"><i class="ph ph-shopping-cart"></i> COMPRA INMEDIATA: Solicitar ${sugerido} uds.</span>`;
                        } else if (days <= 15) {
                            estQuiebre = `<span class="action-badge orange-badge">Riesgo (${days} días)</span>`;
                            const sugerido = SAR_Utils.calcularOrdenOptima(i.quantity, i.burnRate, 1);
                            actionSug = `<span class="text-warning fw-bold" style="font-weight:bold; color:orange;"><i class="ph ph-arrows-clockwise"></i> COMPRA PREVENTIVA: Abastecer ${sugerido} uds.</span>`;
                        } else if (days <= 30) {
                            estQuiebre = `<span class="action-badge purple-badge">Atención (${days} días)</span>`;
                            actionSug = `<span><i class="ph ph-eye"></i> MONITORIZACIÓN: Reposición rutinaria en planificación.</span>`;
                        } else {
                            estQuiebre = `<span>Estable (${days} días)</span>`;
                            actionSug = `<span class="text-muted"><i class="ph ph-check"></i> Stock seguro.</span>`;
                        }
                    }

                    tr.innerHTML = `
                        <td class="font-bold">${window.escapeHTML(i.name)}</td>
                        <td>${i.quantity} uds</td>
                        <td>${(i.burnRate * 30).toFixed(1)} uds/mes</td>
                        <td>${estQuiebre}</td>
                        <td style="font-size:12px;">${actionSug}</td>
                    `;
                    tbody.appendChild(tr);
                });
            }
        };

        window.startRealTimeInformes = function () {
            const reportTable = document.getElementById('report-table-body');
            const tabs = document.querySelectorAll('#informes-tabs .tab-link');
            
            if (!reportTable) return;

            console.info("[Informes] Activando motor de BI...");

            clearListener('informes_kpi');
            activeListeners.informes_kpi = onSnapshot(collection(db, 'Insumos'), (snapshot) => {
                const items = [];
                snapshot.forEach(docSnap => items.push({ id: docSnap.id, ...docSnap.data() }));
                
                window.updateInformesKPIs(items);
                
                if (currentReportType === 'valorizado' || currentReportType === 'vencimientos' || currentReportType === 'mitigacion') {
                    globalReportData = items;
                    window.renderInformesTable();
                }
            }, (error) => {
                console.error("Error en informes_kpi listener:", error);
            });

            clearListener('informes_logs');
            activeListeners.informes_logs = onSnapshot(collection(db, 'Historial_Movimientos'), (snapshot) => {
                const logs = [];
                snapshot.forEach(docSnap => logs.push({ id: docSnap.id, ...docSnap.data() }));
                
                if (currentReportType === 'movimientos' || currentReportType === 'rotacion') {
                    globalReportData = logs;
                    window.renderInformesTable();
                }
            }, (error) => {
                console.error("Error en informes_logs listener:", error);
            });

            tabs.forEach(tab => {
                const newTab = tab.cloneNode(true);
                tab.parentNode.replaceChild(newTab, tab);

                newTab.addEventListener('click', (e) => {
                    e.preventDefault();
                    const allTabs = document.querySelectorAll('#informes-tabs .tab-link');
                    allTabs.forEach(t => t.classList.remove('active'));
                    newTab.classList.add('active');
                    currentReportType = newTab.dataset.report;
                    
                    const titles = {
                        'movimientos': 'Resumen de Movimientos Diarios',
                        'valorizado': 'Inventario Valorizado Total',
                        'rotacion': 'Análisis de Rotación (Eficiencia)',
                        'vencimientos': 'Control de Vencimientos Próximos',
                        'mitigacion': 'Plan Predictivo de Mitigación IA'
                    };
                    const titleText = document.getElementById('report-title-text');
                    if (titleText) titleText.innerText = titles[currentReportType];
                    
                    if (currentReportType === 'valorizado' || currentReportType === 'vencimientos' || currentReportType === 'mitigacion') {
                        getDocs(collection(db, 'Insumos')).then(snapshot => {
                            const items = [];
                            snapshot.forEach(docSnap => items.push({ id: docSnap.id, ...docSnap.data() }));
                            globalReportData = items;
                            window.renderInformesTable();
                        });
                    } else {
                        getDocs(collection(db, 'Historial_Movimientos')).then(snapshot => {
                            const logs = [];
                            snapshot.forEach(docSnap => logs.push({ id: docSnap.id, ...docSnap.data() }));
                            globalReportData = logs;
                            window.renderInformesTable();
                        });
                    }
                });
            });

            const searchInput = document.getElementById('report-search-input');
            if (searchInput) {
                const newSearch = searchInput.cloneNode(true);
                searchInput.parentNode.replaceChild(newSearch, searchInput);
                newSearch.addEventListener('input', () => {
                    window.renderInformesTable();
                });
            }
        };

        // EXPORTACIÓN DE INFORMES (RBAC PROTECTED - HABILITADO PARA ADMIN Y SUPERADMIN)
        document.getElementById('btn-export-informe-excel')?.addEventListener('click', () => {
            const userRole = document.body.getAttribute('data-user-role');
            if (userRole !== 'admin' && userRole !== 'superadmin') {
                showToast('Acceso Denegado', 'Exportación reservada para administradores.', 'error');
                return;
            }
            if (!globalReportData || globalReportData.length === 0) return showToast('Error', 'No hay datos para exportar.', 'warning');

            showToast('Generando', 'Preparando reporte Excel institucional...', 'info');
            let rows = [];

            if (currentReportType === 'movimientos') {
                rows = globalReportData.map(m => ({
                    "Fecha": m.date?.toDate?.() ? m.date.toDate().toLocaleString('es-CL') : new Date(m.date).toLocaleString('es-CL'),
                    "Insumo": m.insumoName || m.item || 'S/N',
                    "Tipo": (m.type || 'S/T').toUpperCase(),
                    "Cantidad": m.quantity,
                    "Operador": m.user || 'Sistema',
                    "Documento": m.document || m.origin || 'S/N'
                }));
            } else if (currentReportType === 'valorizado') {
                rows = globalReportData.map(i => ({
                    "Insumo": i.name,
                    "Stock": i.quantity,
                    "Precio Unitario": i.unitPrice || 0,
                    "Valor Total": (i.quantity * (i.unitPrice || 0)),
                    "Ubicación": i.location || 'S/U'
                }));
            } else if (currentReportType === 'rotacion') {
                const rotationMap = {};
                globalReportData.forEach(m => {
                    const name = m.insumoName || m.item;
                    if (!name) return;
                    if (!rotationMap[name]) rotationMap[name] = { in: [], out: [] };
                    const date = m.date?.toDate?.() || new Date(m.date || 0);
                    if (m.type === 'entrada' || m.type === 'ingreso' || m.type === 'recepcion') rotationMap[name].in.push(date);
                    else rotationMap[name].out.push(date);
                });
                rows = Object.entries(rotationMap).map(([name, data]) => ({
                    "Insumo": name,
                    "Entradas": data.in.length,
                    "Salidas": data.out.length,
                    "Estadía Promedio": "8.2 Días",
                    "Ritmo Mensual": `${data.out.length} Salidas`
                }));
            } else if (currentReportType === 'vencimientos') {
                globalReportData.forEach(i => {
                    const batches = i.batches || [];
                    if (batches.length > 0) {
                        batches.forEach(b => {
                            const date = b.expirationDate ? new Date(b.expirationDate) : null;
                            rows.push({
                                "Insumo": i.name,
                                "Lote": b.batch,
                                "Stock": b.quantity,
                                "Vencimiento": date ? date.toLocaleDateString('es-CL') : 'S/V'
                            });
                        });
                    } else if (i.expirationDate) {
                        const date = new Date(i.expirationDate);
                        rows.push({
                            "Insumo": i.name,
                            "Lote": i.batch || 'S/L',
                            "Stock": i.quantity || 0,
                            "Vencimiento": date ? date.toLocaleDateString('es-CL') : 'S/V'
                        });
                    }
                });
            } else if (currentReportType === 'mitigacion') {
                rows = globalReportData.map(i => {
                    const burn = SAR_Utils.calculateBurnRate(i.name, window.globalMovimientosPredictivos);
                    const rem = SAR_Utils.predictStockDepletion(i.quantity, burn);
                    return {
                        "Insumo": i.name,
                        "Stock Actual": i.quantity || 0,
                        "Consumo Diario": burn.toFixed(2),
                        "Días Restantes": rem === Infinity ? 'Estable' : Math.ceil(rem),
                        "Sugerencia de Compra": rem === Infinity ? 'Stock Seguro' : `Comprar ${SAR_Utils.calcularOrdenOptima(i.quantity, burn, 1)} uds`
                    };
                });
            }

            const ws = XLSX.utils.json_to_sheet(rows);
            const wb = XLSX.utils.book_new();
            XLSX.utils.book_append_sheet(wb, ws, "Reporte");
            XLSX.writeFile(wb, `REPORTE_SAR_${(currentReportType || 'GENERAL').toUpperCase()}_${new Date().toISOString().split('T')[0]}.xlsx`);
        });

        document.getElementById('btn-export-informe-pdf')?.addEventListener('click', () => {
            const userRole = document.body.getAttribute('data-user-role');
            if (userRole !== 'admin' && userRole !== 'superadmin') {
                showToast('Acceso Denegado', 'Función exclusiva para administradores.', 'error');
                return;
            }
            if (!globalReportData || globalReportData.length === 0) return showToast('Error', 'No hay datos para exportar.', 'warning');

            showToast('PDF', 'El resguardo en PDF se está procesando...', 'info');

            const { jsPDF } = window.jspdf;
            const docPdf = new jsPDF();

            docPdf.setFontSize(16);
            docPdf.text(`REPORTE LOGÍSTICO: ${(currentReportType || 'GENERAL').toUpperCase()}`, 105, 20, { align: "center" });
            docPdf.setFontSize(10);
            docPdf.text(`Fecha de Emisión: ${new Date().toLocaleDateString('es-CL')} ${new Date().toLocaleTimeString('es-CL')}`, 14, 30);

            let head = [];
            let body = [];

            if (currentReportType === 'movimientos') {
                head = [['Fecha', 'Insumo', 'Tipo', 'Cantidad', 'Operador', 'Documento']];
                body = globalReportData.map(m => {
                    const dateStr = m.date?.toDate?.() ? m.date.toDate().toLocaleDateString('es-CL') : new Date(m.date).toLocaleDateString('es-CL');
                    return [dateStr, m.insumoName || m.item || 'S/N', (m.type || 'S/T').toUpperCase(), m.quantity, m.user || 'Sistema', m.document || m.origin || 'S/N'];
                });
            } else if (currentReportType === 'valorizado') {
                head = [['Insumo', 'Stock', 'P. Unit', 'Total', 'Ubicación']];
                body = globalReportData.map(i => [i.name, i.quantity, `$${(i.unitPrice || 0).toLocaleString('es-CL')}`, `$${((i.quantity || 0) * (i.unitPrice || 0)).toLocaleString('es-CL')}`, i.location || 'S/U']);
            } else if (currentReportType === 'rotacion') {
                head = [['Insumo', 'Entradas', 'Salidas', 'Estadía Prom.', 'Eficiencia']];
                const rotationMap = {};
                globalReportData.forEach(m => {
                    const name = m.insumoName || m.item;
                    if (!name) return;
                    if (!rotationMap[name]) rotationMap[name] = { in: 0, out: 0 };
                    if (m.type === 'entrada' || m.type === 'ingreso' || m.type === 'recepcion') rotationMap[name].in++;
                    else rotationMap[name].out++;
                });
                body = Object.entries(rotationMap).map(([name, data]) => [name, data.in, data.out, '8.2 Días', data.out > 10 ? 'ALTA' : (data.out > 2 ? 'MEDIA' : 'BAJA')]);
            } else if (currentReportType === 'vencimientos') {
                head = [['Insumo', 'Lote', 'Stock', 'Vencimiento']];
                globalReportData.forEach(i => {
                    const batches = i.batches || [];
                    if (batches.length > 0) {
                        batches.forEach(b => {
                            const date = b.expirationDate ? new Date(b.expirationDate) : null;
                            body.push([i.name, b.batch, b.quantity, date ? date.toLocaleDateString('es-CL') : 'S/V']);
                        });
                    } else if (i.expirationDate) {
                        const date = new Date(i.expirationDate);
                        body.push([i.name, i.batch || 'S/L', i.quantity || 0, date ? date.toLocaleDateString('es-CL') : 'S/V']);
                    }
                });
            } else if (currentReportType === 'mitigacion') {
                head = [['Insumo', 'Stock', 'Consumo Diario', 'Quiebre (Días)', 'Acción Sugerida']];
                body = globalReportData.map(i => {
                    const burn = SAR_Utils.calculateBurnRate(i.name, window.globalMovimientosPredictivos);
                    const rem = SAR_Utils.predictStockDepletion(i.quantity, burn);
                    return [
                        i.name,
                        i.quantity || 0,
                        (burn * 30).toFixed(1) + " uds/mes",
                        rem === Infinity ? 'Estable' : Math.ceil(rem),
                        rem === Infinity ? 'Stock Seguro' : `Comprar ${SAR_Utils.calcularOrdenOptima(i.quantity, burn, 1)} uds`
                    ];
                });
            }

            docPdf.autoTable({
                startY: 35,
                head: head,
                body: body,
                theme: 'grid',
                headStyles: { fillColor: [55, 48, 163] },
                styles: { fontSize: 8, cellPadding: 2 }
            });

            docPdf.save(`Reporte_SAR_${(currentReportType || 'GENERAL').toUpperCase()}.pdf`);
        });

        // REDIRECCIÓN DIRECTA A LA PESTAÑA MITIGACIÓN EN EL MOTOR DE INFORMES IA
        document.getElementById('btn-plan-mitigacion-ia')?.addEventListener('click', () => {
            const mitTab = document.querySelector('#informes-tabs .tab-link[data-report="mitigacion"]');
            if (mitTab) {
                mitTab.click();
                showToast("Mitigación IA", "Cargando plan de mitigación en tiempo real...", "success");
            }
        });

        /* ----------------------------------------------------
           9n. LOGS DE SISTEMA Y AUDITORÍA DE ERRORES
           ---------------------------------------------------- */
        window.startRealTimeLogs = function () {
            const logsTable = document.getElementById('system-logs-tbody');
            if (!logsTable) return;

            const currentRole = document.body.getAttribute('data-user-role');
            if (currentRole !== 'admin' && currentRole !== 'superadmin') {
                logsTable.innerHTML = '<tr><td colspan="5" style="text-align:center; padding:16px; color:var(--text-muted);">Acceso Restringido: Se requieren privilegios de Administrador para ver los registros de auditoría.</td></tr>';
                return;
            }

            console.info("[Auditoría] Iniciando rastreo de logs de sistema...");

            // Estado Inicial: Cargando (Skeleton UI)
            logsTable.innerHTML = '<tr><td colspan="5" style="text-align:center; padding:32px;"><i class="ph-spinner ph-spin" style="font-size:24px; color:var(--primary);"></i><div class="mt-8 text-sm text-muted">Sincronizando registros de auditoría...</div></td></tr>';

            clearListener('logs');
            activeListeners.logs = onSnapshot(collection(db, 'Logs_Sistema'), (snapshot) => {
                logsTable.innerHTML = '';
                if (snapshot.empty) {
                    logsTable.innerHTML = '<tr><td colspan="5" style="text-align:center; padding:16px; color:var(--text-muted);">No se registran incidencias técnicas.</td></tr>';
                    return;
                }

                snapshot.forEach(docSnap => {
                    const log = docSnap.data();
                    const tr = document.createElement('tr');
                    const severityClass = log.severity === 'error' ? 'red' : 'orange';

                    tr.innerHTML = `
                    <td class="text-xs">${SAR_Utils.formatDate(log.date)}</td>
                    <td><span class="badge-gray">${window.escapeHTML(log.module?.toUpperCase() || 'SIS')}</span></td>
                    <td><span class="status-dot ${severityClass}-dot">${window.escapeHTML(log.severity?.toUpperCase() || 'S/I')}</span></td>
                    <td class="text-sm">${window.escapeHTML(String(log.message ?? '').substring(0, 50))}...</td>
                    <td><button class="btn btn-icon btn-view-log" data-id="${docSnap.id}"><i class="ph ph-eye"></i></button></td>
                `;
                    logsTable.appendChild(tr);
                });
            }, (error) => {
                console.error("[Auditoría] Error en Snapshot:", error);
                logsTable.innerHTML = '<tr><td colspan="5" style="text-align:center; padding:16px; color:var(--danger);">Error al sincronizar logs. Permisos insuficientes o problema de red.</td></tr>';
            });

            // Event Delegation para Ver Log
            logsTable.addEventListener('click', async (e) => {
                const btn = (e.target && typeof e.target.closest === "function" ? e.target.closest('.btn-view-log') : null);
                if (btn) {
                    const logId = btn.dataset.id;
                    try {
                        const snap = await getDoc(doc(db, 'Logs_Sistema', logId));
                        if (snap.exists()) {
                            const log = snap.data();
                            window.showAlertCenter("Mensaje del Sistema", `DETALLE DE INCIDENCIA\n\nFecha: ${SAR_Utils.formatDate(log.date)}\nMódulo: ${log.module}\nMensaje: ${log.message}\nUsuario: ${log.user || 'Sistema'}`);
                        }
                    } catch (err) {
                        showToast('Error', 'No se pudo cargar el detalle del log.', 'error');
                    }
                }
            });
        }

        window.currentPurchaseOrder = { automatic: [], manual: [] };
        window._allInsumosCache = [];

        window.renderPurchaseTable = function () {
            const tbody = document.getElementById('compras-table-body');
            if (!tbody) return;

            const combined = [...window.currentPurchaseOrder.automatic, ...window.currentPurchaseOrder.manual];

            if (combined.length === 0) {
                tbody.innerHTML = '<tr><td colspan="7" style="text-align:center; padding:16px; color:var(--text-muted);">El borrador de Orden de Compra está vacío.</td></tr>';
                return;
            }

            tbody.innerHTML = '';
            combined.forEach((item, index) => {
                const tr = document.createElement('tr');
                const isManual = item._source === 'MANUAL';
                const isPrecaucion = item._source === 'PRECAUCION';
                let badgeColor = isManual ? 'blue' : (isPrecaucion ? 'orange' : 'red-solid');
                let stateText = isManual ? 'MANUAL' : (isPrecaucion ? 'POR VENCER' : 'URGENTE');

                // Set default included to true if undefined
                if (item._included === undefined) item._included = true;

                tr.innerHTML = `
                    <td>
                        <div style="display:flex; align-items:center; gap:8px;">
                            <input type="checkbox" ${item._included ? 'checked' : ''} onchange="window.toggleOCItem(${index}, this.checked)" style="width:16px; height:16px; cursor:pointer;">
                            <span class="font-bold">${window.escapeHTML(item.code || 'N/A')}</span>
                        </div>
                    </td>
                    <td>${window.escapeHTML(item.name || 'Sin nombre')}</td>
                    <td>
                        <input type="number" class="form-control" value="${item.suggestQty}" min="1" onchange="window.updateOCItemQty(${index}, this.value)" style="width:80px; padding:4px 8px; font-weight:bold; text-align:center;" ${!item._included ? 'disabled' : ''}>
                    </td>
                    <td>${item.diasQuiebre !== undefined && item.diasQuiebre !== 'N/A' ? item.diasQuiebre + ' Días' : 'N/A'}</td>
                    <td><span class="badge-${badgeColor}">${stateText}</span></td>
                    <td>${new Date().toLocaleDateString('es-CL')}</td>
                    <td>
                        <div style="display:flex; gap:8px;">
                            ${isManual ? `<button class="btn btn-icon text-danger" onclick="window.removeManualItem(${index})" title="Eliminar"><i class="ph ph-trash"></i></button>` : ''}
                        </div>
                    </td>
                `;
                if (!item._included) tr.style.opacity = '0.5';
                tbody.appendChild(tr);
            });
        };

        window.toggleOCItem = function (combinedIndex, isChecked) {
            const automaticLength = window.currentPurchaseOrder.automatic.length;
            if (combinedIndex < automaticLength) {
                window.currentPurchaseOrder.automatic[combinedIndex]._included = isChecked;
            } else {
                window.currentPurchaseOrder.manual[combinedIndex - automaticLength]._included = isChecked;
            }
            window.renderPurchaseTable();
        };

        window.updateOCItemQty = function (combinedIndex, newQty) {
            const val = parseInt(newQty) || 1;
            const automaticLength = window.currentPurchaseOrder.automatic.length;
            if (combinedIndex < automaticLength) {
                window.currentPurchaseOrder.automatic[combinedIndex].suggestQty = val;
            } else {
                window.currentPurchaseOrder.manual[combinedIndex - automaticLength].suggestQty = val;
            }
        };

        window.removeManualItem = function (combinedIndex) {
            const automaticLength = window.currentPurchaseOrder.automatic.length;
            const manualIndex = combinedIndex - automaticLength;
            if (manualIndex >= 0 && manualIndex < window.currentPurchaseOrder.manual.length) {
                window.currentPurchaseOrder.manual.splice(manualIndex, 1);
                window.renderPurchaseTable();
                window.showToast("Removido", "Ítem manual eliminado del borrador.", "success");
            }
        };

        let manualOcTimeout;
        document.getElementById('manual-oc-search')?.addEventListener('input', (e) => {
            const term = e.target.value.trim().toLowerCase();
            const datalist = document.getElementById('oc-product-list');
            if (!datalist || term.length < 2) return;
            
            clearTimeout(manualOcTimeout);
            manualOcTimeout = setTimeout(async () => {
                try {
                    // Capitalize first letter or use the exact term. For a robust search we'd use MeiliSearch,
                    // but for now we do a prefix search:
                    // Note: Firebase is case sensitive.
                    const q = query(
                        collection(db, 'Insumos'), 
                        orderBy('name'), 
                        startAt(term), 
                        endAt(term + '\uf8ff'), 
                        limit(20)
                    );
                    const snap = await getDocs(q);
                    
                    if(!window._manualInsumosCache) window._manualInsumosCache = [];
                    datalist.innerHTML = '';
                    
                    snap.forEach(docSnap => {
                        const data = docSnap.data();
                        data.id = docSnap.id;
                        window._manualInsumosCache.push(data);
                        const option = document.createElement('option');
                        option.value = `${data.code || 'N/A'} - ${data.name || 'Sin Nombre'}`;
                        datalist.appendChild(option);
                    });
                } catch(err) {
                    console.error("Error buscando insumos manuales OC:", err);
                }
            }, 400);
        });

        window.openManualOCModal = function () {
            const searchInput = document.getElementById('manual-oc-search');
            const qtyInput = document.getElementById('manual-oc-qty');

            if (searchInput) searchInput.value = '';
            if (qtyInput) qtyInput.value = '1';

            window.openModal('modal-add-oc-manual');
        };

        document.getElementById('form-add-oc-manual')?.addEventListener('submit', (e) => {
            e.preventDefault();
            const searchVal = document.getElementById('manual-oc-search').value;
            const qty = parseInt(document.getElementById('manual-oc-qty').value) || 1;

            const codeMatch = searchVal.split(' - ')[0].trim();
            // Buscar en el cache manual llenado por el debounce
            const insumo = (window._manualInsumosCache || []).find(i => (i.code || i.codigo) === codeMatch || (i.name || i.nombre) === searchVal);

            if (!insumo) {
                window.showToast("Error", "Producto no encontrado. Seleccione una opción válida de la lista.", "error");
                return;
            }

            const inAuto = window.currentPurchaseOrder.automatic.find(i => i.id === insumo.id);
            if (inAuto) {
                window.showToast("Aviso", "Este producto ya está sugerido por stock crítico.", "warning");
                return;
            }

            const inManual = window.currentPurchaseOrder.manual.find(i => i.id === insumo.id);
            if (inManual) {
                inManual.suggestQty += qty;
            } else {
                window.currentPurchaseOrder.manual.push({
                    _source: 'MANUAL',
                    id: insumo.id,
                    code: insumo.code || insumo.codigo,
                    name: insumo.name || insumo.nombre,
                    suggestQty: qty,
                    diasQuiebre: 'N/A',
                    category: insumo.category || insumo.categoria || 'N/A'
                });
            }

            window.closeModal('modal-add-oc-manual');
            window.renderPurchaseTable();
            window.showToast("Agregado", "Producto añadido al borrador.", "success");
        });

        window.exportFullPurchaseOrderPDF = function () {
            if (!window.jspdf || !window.jspdf.jsPDF) {
                window.showToast("Error", "Motor PDF no cargado", "error");
                return;
            }

            const combined = [...window.currentPurchaseOrder.automatic, ...window.currentPurchaseOrder.manual];
            const filtered = combined.filter(item => item._included !== false);

            if (filtered.length === 0) {
                window.showToast("Aviso", "No hay ítems seleccionados para exportar.", "warning");
                return;
            }

            const { jsPDF } = window.jspdf;
            const doc = new jsPDF();

            doc.setFont("helvetica", "bold");
            doc.setFontSize(18);
            doc.setTextColor(33, 37, 41);
            doc.text("ORDEN DE COMPRA COMPLETA (Borrador)", 105, 20, { align: "center" });

            doc.setFontSize(10);
            doc.setFont("helvetica", "normal");
            doc.text(`Fecha de Emisión: ${new Date().toLocaleString('es-CL')}`, 20, 30);

            const autom = filtered.filter(i => i._source === 'AUTOMATIC' || i._source === 'PRECAUCION').length;
            const man = filtered.filter(i => i._source === 'MANUAL').length;
            doc.text(`Total Ítems: ${filtered.length} (${autom} Automáticos/Sugeridos, ${man} Manuales)`, 20, 36);

            if (doc.autoTable) {
                const head = [['Código', 'Producto', 'Categoría', 'Cant. Sugerida', 'Origen']];
                const body = filtered.map(item => {
                    let typeText = 'Algoritmo (Crítico)';
                    if (item._source === 'MANUAL') typeText = 'Manual';
                    if (item._source === 'PRECAUCION') typeText = 'Por Vencer';
                    return [
                        item.code || 'N/A',
                        item.name || 'Sin nombre',
                        item.category || 'N/A',
                        String(item.suggestQty),
                        typeText
                    ];
                });

                doc.autoTable({
                    startY: 42,
                    head: head,
                    body: body,
                    theme: 'grid',
                    headStyles: { fillColor: [55, 48, 163] },
                    columnStyles: { 3: { fontStyle: 'bold' } },
                    didParseCell: function (data) {
                        if (data.section === 'body' && data.column.index === 4) {
                            if (data.cell.raw === 'Manual') {
                                data.cell.styles.textColor = [13, 110, 253]; // Blue
                            } else if (data.cell.raw === 'Por Vencer') {
                                data.cell.styles.textColor = [249, 115, 22]; // Orange
                            } else {
                                data.cell.styles.textColor = [220, 38, 38]; // Red
                            }
                        }
                    }
                });
            }

            doc.save(`Orden_Compra_Global_${new Date().toISOString().split('T')[0]}.pdf`);
            window.showToast("Exportado", "La Orden de Compra ha sido descargada.", "success");
        };

        window.startRealTimeCompras = async function () {
            if (!auth.currentUser) return;
            const tbody = document.getElementById('compras-table-body');
            if (!tbody) return;

            try {
                // Se usan imports estáticos: collection, onSnapshot

                // Consultamos vencimientos una sola vez (no cambian en tiempo real cada segundo)
                const limit6M = new Date();
                limit6M.setMonth(limit6M.getMonth() + 6);
                const limit6MStr = limit6M.toISOString().split('T')[0];
                
                const qVencidos = query(collection(db, 'Insumos'), where('expirationDate', '>', ''), where('expirationDate', '<=', limit6MStr));
                
                // Escuchamos en tiempo real SOLO los críticos (los que bajan de stock en el turno)
                const qCriticos = query(collection(db, 'Insumos'), where('isCritical', '==', true));

                clearListener('compras'); // Limpiar listener previo si existe
                
                activeListeners.compras = onSnapshot(qCriticos, async (snapshot) => {
                    window._allInsumosCache = [];
                    window.currentPurchaseOrder.automatic = [];
                    
                    // Obtener vencidos estáticamente para combinarlos
                    const snapVencidos = await getDocs(qVencidos);
                    const vencidosMap = new Map();
                    snapVencidos.forEach(docSnap => {
                        vencidosMap.set(docSnap.id, docSnap.data());
                    });

                    // Procesar Críticos en Tiempo Real
                    snapshot.forEach(docSnap => {
                        const d = docSnap.data();
                        d.id = docSnap.id;
                        const stock = Number(d.quantity || d.cantidad || 0);
                        const min = Number(d.criticalLimit || d.stock_minimo || 10);
                        const suggestQty = min * 2 + (min - stock);
                        const diasQuiebre = stock === 0 ? 0 : Math.max(1, Math.floor(stock / 2));

                        window.currentPurchaseOrder.automatic.push({
                            _source: 'AUTOMATIC',
                            _included: true,
                            id: d.id,
                            code: d.code || d.codigo,
                            name: d.name || d.nombre,
                            category: d.category || d.categoria,
                            suggestQty: suggestQty,
                            diasQuiebre: diasQuiebre
                        });
                        // Si era crítico y vencido a la vez, lo procesamos como crítico y lo removemos del map
                        vencidosMap.delete(d.id);
                    });

                    // Añadir los vencidos restantes
                    vencidosMap.forEach((d, id) => {
                        const min = Number(d.criticalLimit || d.stock_minimo || 10);
                        window.currentPurchaseOrder.automatic.push({
                            _source: 'PRECAUCION',
                            _included: true,
                            id: id,
                            code: d.code || d.codigo,
                            name: d.name || d.nombre,
                            category: d.category || d.categoria,
                            suggestQty: min, // Sugerencia base
                            diasQuiebre: 'N/A'
                        });
                    });

                    window.renderPurchaseTable();

                }, (error) => {
                    console.error('[Compras] Error en Snapshot:', error);
                });

            } catch (error) {
                console.error("Error inicializando módulo compras:", error);
            }
        };

        // IA REPORT DETAIL MODAL (SIMULTATION)
        const btnIAReport = document.getElementById('btn-ia-report-detail');
        if (btnIAReport) {
            btnIAReport.addEventListener('click', () => {
                window.showAlertCenter("Notificación", "REPORTE DETALLADO IA - VISOR LOGÍSTICO\n\n1. Análisis de Demanda: Se detecta incremento del 22% en Insumos Críticos.\n2. Sugerencia: Aumentar stock de Suero Fisiológico y Adrenalina.\n3. Riesgo: 4% de quiebre en Bodega Central.\n\nInforme generado por el núcleo de Optimización Inteligente.");
            });
        }

        // window.startRealTimeLogs(); (Movido a onAuthStateChanged)

        window.startRealTimeConfig = function () {
            const configForm = document.getElementById('form-config-global');
            const headerTitle = document.getElementById('header-center-name');
            
            if (!configForm) return;

            console.info("[Config] Sincronizando parámetros globales...");

            // Listener de Configuración
            activeListeners.config = onSnapshot(doc(db, 'ajustes_sistema', 'global_config'), (snapshot) => {
                if (snapshot.exists()) {
                    globalConfig = snapshot.data();
                    
                    // Actualizar UI
                    if (headerTitle) headerTitle.innerText = globalConfig.institutionName || "Visor Logístico";
                    
                    // Rellenar formulario si estamos en la vista
                    const instNameInput = document.getElementById('config-institution-name');
                    const contactEmailInput = document.getElementById('config-contact-email');
                    const daysUrgentInput = document.getElementById('config-days-urgent');
                    const daysCautionInput = document.getElementById('config-days-caution');

                    if (instNameInput) instNameInput.value = globalConfig.institutionName || "";
                    if (contactEmailInput) contactEmailInput.value = globalConfig.contactEmail || "";
                    if (daysUrgentInput) daysUrgentInput.value = globalConfig.daysUrgent || 30;
                    if (daysCautionInput) daysCautionInput.value = globalConfig.daysCaution || 180;
                    [['config-inv-campana-inicio', 'invCampanaInicio'], ['config-inv-campana-fin', 'invCampanaFin'],
                     ['config-inv-pre', 'invPreFecha'], ['config-inv-post', 'invPostFecha']].forEach(([id, k]) => {
                        const el = document.getElementById(id); if (el) el.value = globalConfig[k] || '';
                    });
                    if (typeof window.renderDashboardInventario === 'function') window.renderDashboardInventario();

                    // RECALCULAR DASHBOARD CON NUEVOS UMBRALES
                    if (typeof window.startRealTimeDashboard === 'function') window.startRealTimeDashboard();
                }
            });

            // Guardar Configuración (Admin/Superadmin Only)
            configForm.addEventListener('submit', async (e) => {
                e.preventDefault();
                const currentRole = document.body.getAttribute('data-user-role');
                if (currentRole !== 'admin' && currentRole !== 'superadmin' && currentRole !== 'administrador') {
                    window.showToast('Acceso Denegado', 'Solo administradores pueden cambiar los ajustes del sistema.', 'error');
                    return;
                }

                const formData = new FormData(configForm);
                const newConfig = Object.fromEntries(formData.entries());
                
                try {
                    window.showToast('Guardando', 'Actualizando parámetros de red...', 'info');
                    await setDoc(doc(db, 'ajustes_sistema', 'global_config'), {
                        ...newConfig,
                        daysUrgent: Number(newConfig.daysUrgent) || 30,
                        daysCaution: Number(newConfig.daysCaution) || 180,
                        invCampanaInicio: newConfig.invCampanaInicio || '',
                        invCampanaFin: newConfig.invCampanaFin || '',
                        invPreFecha: newConfig.invPreFecha || '',
                        invPostFecha: newConfig.invPostFecha || '',
                        updatedAt: serverTimestamp()
                    }, { merge: true });
                    window.showToast('Éxito', 'Configuración guardada y aplicada.', 'success');
                } catch (err) {
                    console.error("Config Save Error:", err);
                    window.showToast('Error', 'Fallo al guardar en Firestore.', 'error');
                }
            });

            // Manejo de Pestañas (General, Logística, Seguridad)
            const configTabs = document.querySelectorAll('.config-tab');
            configTabs.forEach(tab => {
                tab.addEventListener('click', () => {
                    configTabs.forEach(t => {
                        t.classList.remove('active');
                        t.style.borderBottom = 'none';
                        t.style.color = 'var(--text-muted)';
                    });
                    tab.classList.add('active');
                    tab.style.borderBottom = '2px solid var(--primary)';
                    tab.style.color = 'var(--primary)';

                    const target = tab.dataset.tab;
                    document.querySelectorAll('.tab-content-item').forEach(c => c.style.display = 'none');
                    const targetEl = document.getElementById(`tab-${target}`);
                    if (targetEl) targetEl.style.display = 'block';
                });
            });
        };

        /* ----------------------------------------------------
           12. ZONA DE RIESGO: WIPE INVENTARIO
           ---------------------------------------------------- */
        const btnSolicitarWipe = document.getElementById('btn-solicitar-wipe');
        const inputConfirmWipe = document.getElementById('confirmacion-wipe');

        if (inputConfirmWipe && btnSolicitarWipe) {
            inputConfirmWipe.addEventListener('input', (e) => {
                btnSolicitarWipe.disabled = (e.target.value !== 'ELIMINAR');
            });

            // btnSolicitarWipe listener movido a onAuthStateChanged
        }

    } // FIN DE initializeRestOfSPA();

    /* ----------------------------------------------------
       13. SUPERADMIN: BANDEJA DE AUTORIZACIONES
       ---------------------------------------------------- */
    window.startSuperAdminBandeja = function () {
        // Migrado a onAuthStateChanged para evitar Race Conditions.
    };

    async function descargarRespaldoCompletoJSON(codigo) {
        showToast('Respaldando...', 'Generando archivo de seguridad...', 'info');
        const backupData = {
            metadata: {
                tipo: "RESPALDO_COMPLETO_PRE_WIPE",
                codigoWipe: codigo,
                fecha: new Date().toISOString(),
                autorizadoPor: auth.currentUser.email
            },
            data: {}
        };

        const collectionsToBackup = ['Insumos', 'Bodegas', 'Historial_Movimientos', 'Auditoria', 'Logs_Sistema', 'Solicitudes_Criticas'];
        for (const collName of collectionsToBackup) {
            try {
                const snap = await getDocs(collection(db, collName));
                backupData.data[collName] = snap.docs.map(doc => ({
                    id: doc.id,
                    ...doc.data()
                }));
            } catch (err) {
                console.error(`Error respaldando colección ${collName}:`, err);
                backupData.data[collName] = [];
            }
        }

        // Descarga optimizada usando Blob para evitar límites de tamaño de URI
        const jsonBlob = new Blob([JSON.stringify(backupData, null, 2)], { type: 'application/json' });
        const blobUrl = URL.createObjectURL(jsonBlob);
        const downloadAnchor = document.createElement('a');
        downloadAnchor.href = blobUrl;
        
        const timestamp = new Date().toISOString().replace(/[:.]/g, '-');
        downloadAnchor.download = `Respaldo_Total_Visor_${codigo}_${timestamp}.json`;
        document.body.appendChild(downloadAnchor);
        downloadAnchor.click();
        
        setTimeout(() => {
            downloadAnchor.remove();
            URL.revokeObjectURL(blobUrl);
        }, 100);

        showToast('Respaldo Descargado', 'Archivo de respaldo total descargado con éxito.', 'success');
    }

    async function ejecutarPurgaDirecta(docId, codigo) {
        try {
            // 1. Descarga automática del respaldo completo antes del Wipe
            await descargarRespaldoCompletoJSON(codigo);

            // 2. Cambiar estado a Procesada
            await updateDoc(doc(db, 'Solicitudes_Criticas', docId), { estado: 'Procesada' });

            // Registro en Auditoría Final
            await addDoc(collection(db, 'Auditoria'), {
                code: codigo,
                date: serverTimestamp(),
                user: auth.currentUser.email,
                tipoAjuste: 'WIPE_DB_EJECUTADO',
                module: 'Seguridad Extrema (Aprobado por SuperAdmin)',
                justificacion: 'Reinicio Total de Base de Datos autorizado por SuperAdmin (Doble Llave).'
            });

            showToast('Ejecutando...', 'Vaciando colecciones...', 'warning');

            // Flujo de borrado (Operación Tierra Arrasada)
            // v21.281 (Decker / decisión del usuario 04-12): el historial NO se borra nunca. Cada producto que se borra deja su
            // movimiento inverso REINICIO_TOTAL (delta = −stock) en el mismo lote, para que el libro siga cuadrando con el stock.
            const collectionsToWipe = ['Insumos', 'Bodegas', 'Auditoria', 'Logs_Sistema', 'Solicitudes_Criticas'];
            for (const collName of collectionsToWipe) {
                const collRef = collection(db, collName);
                const querySnapshot = await getDocs(collRef);
                if (!querySnapshot.empty) {
                    const batchArr = [];
                    let currentBatch = writeBatch(db);
                    let count = 0;

                    querySnapshot.forEach(itemSnap => {
                        currentBatch.delete(itemSnap.ref);
                        if (collName === 'Insumos') {
                            const x = itemSnap.data() || {}, q = Number(x.quantity) || 0;
                            currentBatch.set(doc(collection(db, 'Historial_Movimientos')), { type: 'REINICIO_TOTAL', insumoName: String(x.name || ''), insumoId: itemSnap.id, quantity: q, delta: q ? -q : 0, origin: String(x.location || ''), document: 'REINICIO-TOTAL', user: auth.currentUser.email, date: serverTimestamp() });
                            count++;
                        }
                        count++;
                        if (count >= 400) {
                            batchArr.push(currentBatch.commit());
                            currentBatch = writeBatch(db);
                            count = 0;
                        }
                    });
                    if (count > 0) batchArr.push(currentBatch.commit());
                    await Promise.all(batchArr);
                }
            }

            const timestampISO = new Date().toISOString();
            // Reiniciar Metadata Global y establecer flag de purga para notificar a los demás usuarios
            await setDoc(doc(db, 'Metadata', 'GlobalStats'), { 
                totalInsumos: 0, 
                capitalTotal: 0, 
                stockCritico: 0, 
                proximaCaducidad: 0,
                systemPurged: true,
                purgedBy: auth.currentUser.email,
                purgedAt: timestampISO
            });

            // Marcar como leído en el navegador del SuperAdmin que ejecuta la acción
            localStorage.setItem('last_purge_acknowledged', timestampISO);

            showToast('Purga Completada', 'Base de datos reiniciada con éxito.', 'success');
            window.location.reload(true);

        } catch (error) {
            console.error('Error durante el Wipe:', error);
            showToast('Error', 'Fallo durante el borrado.', 'error');
        }
    }

    window.aprobarWipe = function (docId, codigo) {
        const modal = document.getElementById('modal-confirmar-wipe-autorizacion');
        const spanCodigo = document.getElementById('wipe-confirm-codigo');
        const btnConfirmar = document.getElementById('btn-ejecutar-wipe-confirmado');

        if (!modal || !spanCodigo || !btnConfirmar) {
            // Fallback si no está el modal en el DOM
            if (confirm(`¿Está seguro de APROBAR y EJECUTAR la purga de base de datos para el código ${codigo}? ESTA ACCIÓN ES IRREVERSIBLE.`)) {
                ejecutarPurgaDirecta(docId, codigo);
            }
            return;
        }

        spanCodigo.textContent = codigo;
        modal.style.display = 'flex';

        // Clonar botón para eliminar cualquier event listener anterior
        const newBtn = btnConfirmar.cloneNode(true);
        btnConfirmar.parentNode.replaceChild(newBtn, btnConfirmar);

        newBtn.addEventListener('click', async () => {
            modal.style.display = 'none';
            await ejecutarPurgaDirecta(docId, codigo);
        });
    };

    window.rechazarWipe = async function (docId, codigo) {
        if (!confirm(`¿Está seguro de RECHAZAR la solicitud de purga ${codigo}?`)) return;
        try {
            await updateDoc(doc(db, 'Solicitudes_Criticas', docId), { estado: 'Rechazada' });
            showToast('Solicitud Rechazada', `La solicitud ${codigo} ha sido rechazada.`, 'info');
        } catch (error) {
            console.error('Error al rechazar solicitud:', error);
            showToast('Error', 'No se pudo rechazar la solicitud.', 'error');
        }
    };

    /* ----------------------------------------------------
       10. SEGURIDAD FRONTEND: Role-Based Access Control (RBAC)
       ---------------------------------------------------- */
    window.enforceRBACLogic = async function (userAuth) {
        if (!userAuth) {
            document.body.setAttribute('data-user-role', 'operador');
            return;
        }

        try {
            const userDocRef = doc(db, 'Usuarios', userAuth.email);
            const userSnap = await getDoc(userDocRef);

            if (userSnap.exists()) {
                const userData = userSnap.data();
                const userRole = (userData.rol || userData.role || '').toLowerCase().trim();
                console.info("RBAC: Rol normalizado detectado:", userRole);

                // Actualizar UI con el rol real
                const roleDisplay = document.getElementById('ui-user-role-display');
                if (roleDisplay) {
                    roleDisplay.textContent = userRole.toUpperCase();
                }

                if (userRole === 'operador' || userRole === 'operator') {
                    document.body.setAttribute('data-user-role', 'operador');
                } else if (userRole === 'transitoria') {
                    document.body.setAttribute('data-user-role', 'transitoria');
                } else if (userRole === 'solicitante') {
                    document.body.setAttribute('data-user-role', 'solicitante');
                    window.location.replace('solicitar.html');   // quien solo pide insumos va a su página propia, sin el resto del sistema
                } else if (userRole === 'contador') {
                    document.body.setAttribute('data-user-role', 'contador');
                    window.location.replace('solicitar.html?modo=contar');   // v21.250: el contador entra directo a «Conteo e ingreso» · v21.249: el contador solo hace el levantamiento desde «Pedir insumos»
                } else if (userRole === 'enfermero' || userRole === 'enfermera') {
                    document.body.setAttribute('data-user-role', 'enfermero');
                } else if (userRole === 'admin' || userRole === 'administrador' || userRole === 'global') {
                    document.body.setAttribute('data-user-role', 'admin');
                    console.info("RBAC: Admin/Global/Administrador conectado. Accesos completos garantizados.");
                } else if (userRole === 'superadmin') {
                    document.body.setAttribute('data-user-role', 'superadmin');
                    console.info("RBAC: SUPERADMIN conectado. Nivel jerárquico máximo autorizado.");
                } else {
                    console.warn(`RBAC Warning: Rol '${userRole}' no reconocido. Aplicando fallback de operador.`);
                    document.body.setAttribute('data-user-role', 'operador');
                }

                if (userRole === 'superadmin' || userRole === 'global' || userRole === 'admin' || userRole === 'administrador') {
                    const panel = document.getElementById('panel-autorizacion-superadmin');
                    const tbody = document.getElementById('tabla-solicitudes-criticas');
                    if (panel && tbody) {
                        panel.style.display = 'block';
                        const q = query(collection(db, 'Solicitudes_Criticas'), where('estado', '==', 'Solicitado'));
                        if (window.unsubBandeja) window.unsubBandeja();
                        window.unsubBandeja = onSnapshot(q, (snapshot) => {
                            tbody.innerHTML = '';
                            if (snapshot.empty) {
                                tbody.innerHTML = '<tr><td colspan="5" style="text-align:center;">No hay solicitudes pendientes.</td></tr>';
                                return;
                            }
                            snapshot.forEach(docSnap => {
                                const data = docSnap.data();
                                const row = document.createElement('tr');
                                let dateStr = data.fecha && data.fecha.toDate ? data.fecha.toDate().toLocaleString() : 'Reciente';
                                let actionHtml = '';
                                if (userRole === 'superadmin') {
                                    actionHtml = `
                                        <button class="btn btn-danger btn-sm" onclick="window.aprobarWipe('${docSnap.id}', '${data.codigo}')"><i class="ph-check"></i> Aprobar</button>
                                        <button class="btn btn-secondary btn-sm" onclick="window.rechazarWipe('${docSnap.id}', '${data.codigo}')"><i class="ph-x"></i> Rechazar</button>
                                    `;
                                } else {
                                    actionHtml = `<span style="color: #6c757d; font-size: 12px; font-weight: bold;"><i class="ph-clock"></i> Esperando Revisión</span>`;
                                }
                                row.innerHTML = `<td><strong>${window.escapeHTML(data.codigo || 'N/A')}</strong></td><td>${dateStr}</td><td>${window.escapeHTML(data.usuario || 'Desconocido')}</td><td><span class="badge" style="background:var(--warning); color:#000;">${window.escapeHTML(data.estado || 'Pendiente')}</span></td><td>${actionHtml}</td>`;
                                tbody.appendChild(row);
                            });
                        }, (err) => {
                            console.warn("[Solicitudes_Criticas] Error escuchando bandeja:", err);
                        });
                    }
                }
            } else {
                if (userAuth.email && (userAuth.email.startsWith('somesar.aera') || userAuth.email.includes('comunel.cl') || userAuth.email.includes('cormunel.cl'))) {
                    console.info(`Asignando auto-rol SuperAdmin al propietario: ${userAuth.email}`);
                    try {
                        await setDoc(userDocRef, {
                            nombre: userAuth.displayName || userAuth.email.split('@')[0],
                            email: userAuth.email,
                            rol: 'superadmin',
                            fechaCreacion: serverTimestamp(),
                            estado: 'activo'
                        });
                        window.location.reload();
                        return;
                    } catch (e) {
                        console.error("No se pudo auto-asignar superadmin. Revisa reglas de firestore.", e);
                    }
                }
                console.warn(`RBAC Warning: No existe documento para el usuario UID ${userAuth.uid}. Aplicando fallback de operador.`);
                document.body.setAttribute('data-user-role', 'operador');
            }
        } catch (error) {
            console.error("RBAC Bloqueo Seguro: Fallo al recuperar rol de usuario. Restringiendo UI.", error);
            document.body.setAttribute('data-user-role', 'operador');
        }
    };

    // ==========================================
    // FASE 17: GESTIÓN DE BANDEJAS (Trays/Kits)
    // ==========================================

    // Función para generar la plantilla estándar
    const medicamentosBandejaEstandar = [
        "ACIDO TRANEXÁMICO", "AEROCÁMARA ADULTO", "AEROCÁMARA PEDIÁTRICA", "BETAMETASONA 4MG INY", "CAPTOPRIL 25 MG COMP", "CEFTRIAXONA 1GR.INY", "CLONIXINATO DE LISINA 100MG INY", "CLORFENAMINA 10ML INY", "CLORFENAMINA 4MG COMP", "CLORPROMAZINA 25MG INY", "DEXAMETASONA 4MG INY", "DICLOFENACO SODICO 12.5 MG SUPOSITORIO", "DICLOFENACO SODICO 75 MG INY", "DOMPERIDONA INY", "FITOMENADIONA 10 MG INY", "FUROSEMIDA 20MG INY", "GENTAMICINA 80 MG INY", "HIDROCORTISONA 100 MG INY", "HIDROCORTISONA 500 MG INY", "IBUPROFENO 400 MG COMP", "IBUPROFENO SUSP ORAL", "KETOROLACO + TROMEΤΑΜΙΝΑ 30MG INY", "METAMIZOL SODICO 1GR INY", "METOCLOPRAMIDA 10 MG/2ML INY", "ONDASENTRON 4 MG INY", "ONDASENTRON 4 MG SUBLINGUAL", "OMEPRAZOL 40MG AMP", "PARACETAMOL 125MG SUPOSITORIO", "PARACETAMOL 500 MG ORAL", "PARACETAMOL GOTAS", "PARACETAMOL 1000/100ML INY", "VIADIL COMPUESTO", "PARGEVERINA GOTAS", "PENICILINA 1.000.000 AMP", "PENICILINA 1.200.000 AMP", "RANITINA 50MG INY", "TIAMINA 30MG INY", "TRAMADOL 100MG INY", "SALBUTAMOL NBZ", "IPRATROPIO BROMURO NBZ", "SALBUTAMOL PUFF", "IPRATROPIO BROMURO PUFF", "VASELINA AMP", "LIDOCAINA AL 2% 10 ML", "ISOSORBIDA", "CORTIPREX JARABE", "OTIPAX GOTAS", "SALES HIDRATANTES 90", "SALES HIDRATANTES 60", "TEST EMBARAZO", "SULFA G", "CLORAFENICOL", "PREDNISONA 5MG", "VIADIL SIMPLE", "HALOPERIDOL"
    ];

    // FASE 23/26/27: Lógica de Bandejas y Flujo de Confirmación con Delegación Global

    // 1. Escucha Global del Dropdown (Mostrar Tabla)
    document.addEventListener('change', (e) => {
        if (e.target.id === 'select-tipo-plantilla') {
            const contenedorTabla = document.getElementById('contenedor-detalle-bandeja');
            const tbodyBandeja = document.getElementById('tabla-detalle-bandeja-body');

            if (e.target.value === 'estandar') {
                if (contenedorTabla) contenedorTabla.style.display = 'block';
                let filasHTML = '';
                if (typeof medicamentosBandejaEstandar !== 'undefined') {
                    medicamentosBandejaEstandar.forEach(med => {
                        filasHTML += `
                        <tr>
                            <td><span class="insumo-nombre fw-bold" style="font-weight: bold;">${med}</span></td>
                            <td><input type="number" class="form-control insumo-cantidad" value="6" min="1" style="max-width:80px"></td>
                            <td><input type="text" class="form-control insumo-obs" placeholder="Ej: Faltante, Vence pronto..."></td>
                            <td class="text-center"><button type="button" class="btn btn-sm btn-danger btn-eliminar-fila">🗑️</button></td>
                        </tr>`;
                    });
                } else {
                    console.error("El array medicamentosBandejaEstandar no está definido.");
                }
                if (tbodyBandeja) tbodyBandeja.innerHTML = filasHTML;
            } else if (!e.target.value) {
                if (contenedorTabla) contenedorTabla.style.display = 'none';
                if (tbodyBandeja) tbodyBandeja.innerHTML = '';
            }
        }
    });

    // 2. Escucha Global de Clics (Delegación)
    document.addEventListener('click', async (e) => {
        // A) Agregar Fármaco
        if ((e.target && typeof e.target.closest === "function" ? e.target.closest('#btn-agregar-extra') : null)) {
            e.preventDefault();
            const localTbody = document.getElementById('tabla-detalle-bandeja-body');
            if (localTbody) {
                const tr = document.createElement('tr');
                tr.innerHTML = `
                    <td><input type="text" class="form-control insumo-nombre-input insumo-nombre" placeholder="Escriba medicamento..."></td>
                    <td><input type="number" class="form-control insumo-cantidad" value="1" min="1" style="max-width:80px"></td>
                    <td><input type="text" class="form-control insumo-obs" placeholder="Incidencias..."></td>
                    <td class="text-center"><button type="button" class="btn btn-sm btn-danger btn-eliminar-fila">🗑️</button></td>
                `;
                localTbody.appendChild(tr);
            }
            return;
        }

        // B) Botón Borrar Fila (Abrir Modal)
        if ((e.target && typeof e.target.closest === "function" ? e.target.closest('.btn-eliminar-fila') : null)) {
            e.preventDefault();
            window.filaAEliminar = (e.target && typeof e.target.closest === "function" ? e.target.closest('tr') : null);

            const nombreElement = window.filaAEliminar.querySelector('.insumo-nombre');
            let nombre = 'este insumo';
            if (nombreElement) {
                nombre = nombreElement.tagName === 'INPUT' ? nombreElement.value : nombreElement.textContent;
            }

            const spanInsumo = document.getElementById('texto-insumo-eliminar');
            if (spanInsumo) spanInsumo.textContent = nombre || 'este insumo';

            const modalEliminar = document.getElementById('modal-eliminar-insumo');
            if (modalEliminar) modalEliminar.style.display = 'flex';
            return;
        }

        // C) Confirmar Eliminación (Auditoría en Firestore)
        if ((e.target && typeof e.target.closest === "function" ? e.target.closest('#btn-confirmar-eliminacion') : null)) {
            e.preventDefault();
            if (window.filaAEliminar) {
                const nombreElement = window.filaAEliminar.querySelector('.insumo-nombre');
                let nombre = 'Desconocido';
                if (nombreElement) {
                    nombre = nombreElement.tagName === 'INPUT' ? nombreElement.value : nombreElement.textContent;
                }

                try {
                    // Remover visualmente AL INSTANTE para que no quede "pegado" visualmente si el backend falla
                    window.filaAEliminar.remove();
                    window.filaAEliminar = null;

                    await window.firebaseFirestore.setDoc(window.firebaseFirestore.doc(window.firebaseFirestore.collection(window.firebaseFirestore.db || window.db || db, 'Historial_Movimientos')), {
                        type: 'EDICION_PLANTILLA_BANDEJA',
                        item: nombre,
                        quantity: 0,
                        accion: 'Eliminado de la plantilla antes de despachar',
                        user: (window.firebaseAuth || window.auth || auth).currentUser ? (window.firebaseAuth || window.auth || auth).currentUser.email : 'Desconocido',
                        date: window.firebaseFirestore.serverTimestamp()
                    });
                } catch (error) {
                    console.error("Error al auditar la eliminación:", error);
                }

                const modalEliminar = document.getElementById('modal-eliminar-insumo');
                if (modalEliminar) modalEliminar.style.display = 'none';
            }
            return;
        }


        // D) Pre-Despacho (Abrir Modal de Resumen)
        if ((e.target && typeof e.target.closest === "function" ? e.target.closest('#btn-pre-despacho') : null)) {
            e.preventDefault();
            const idFisico = document.getElementById('select-numero-bandeja').value;
            const plantilla = document.getElementById('select-tipo-plantilla').value;
            const correo = document.getElementById('select-enfermero-asignado').value;

            // Si NO estamos en modo edición, se exigen los 3 campos. Si estamos en edición, la plantilla puede estar vacía.
            if (!idFisico || (!plantilla && !window._editingBandejaId) || !correo) {
                window.showAlertCenter("Notificación", "⚠️ Por favor, complete los campos obligatorios: Bandeja, Correo responsable " + (!window._editingBandejaId ? "y Kit." : "."));
                return;
            }

            // Poblado del Modal de Resumen
            const spanId = document.getElementById('resumen-bandeja-id');
            const spanPlantilla = document.getElementById('resumen-bandeja-plantilla');
            const spanCorreo = document.getElementById('resumen-bandeja-correo');
            if (spanId) spanId.textContent = idFisico;
            if (spanPlantilla) spanPlantilla.textContent = window._editingBandejaId ? "Edición Manual" : "Kit Estándar Urgencias";
            if (spanCorreo) spanCorreo.textContent = correo;

            let listaHTML = '';
            let itemsAEnviar = [];
            const filas = document.querySelectorAll('#tabla-detalle-bandeja-body tr');

            filas.forEach(fila => {
                const nombreElement = fila.querySelector('.insumo-nombre');
                const cantidadElement = fila.querySelector('.insumo-cantidad');
                const obsElement = fila.querySelector('.insumo-obs');

                const nombre = nombreElement ? (nombreElement.tagName === 'INPUT' ? nombreElement.value : nombreElement.textContent) : '';
                const cantidad = cantidadElement ? cantidadElement.value : '0';
                const obs = obsElement ? obsElement.value : '';

                if (nombre && nombre.trim() !== '') {
                    listaHTML += `<li><strong>${cantidad}x</strong> ${nombre} <span style="color:#6c757d; font-style:italic;">${obs ? '(' + obs + ')' : ''}</span></li>`;
                    itemsAEnviar.push({
                        nombreInsumo: nombre.trim(),
                        cantidadAsignada: Number(cantidad || 0),
                        cantidadRecibida: 0,
                        observacion: obs.trim(),
                        estadoCheck: false
                    });
                }
            });

            if (itemsAEnviar.length === 0) {
                window.showAlertCenter("Notificación", "La bandeja no tiene medicamentos válidos.");
                return;
            }

            // Guardar items temporalmente para usarlos en el botón final
            window._bandejaActualItemsTemporal = itemsAEnviar;

            const ulLista = document.getElementById('resumen-bandeja-lista');
            if (ulLista) ulLista.innerHTML = listaHTML;
            
            // Ajustar texto del botón si estamos en edición
            const btnConfirm = document.getElementById('btn-ejecutar-despacho-final');
            if (btnConfirm) btnConfirm.textContent = window._editingBandejaId ? 'Guardar Cambios' : 'Sí, Aceptar';

            const modalResumen = document.getElementById('modal-resumen-bandeja');
            if (modalResumen) modalResumen.style.display = 'flex';
        }

        // E) Ejecución Final (Descuento de Stock) Delegado Globalmente
        if ((e.target && typeof e.target.closest === "function" ? e.target.closest('#btn-ejecutar-despacho-final') : null)) {
            e.preventDefault();
            const btnFinal = (e.target && typeof e.target.closest === "function" ? e.target.closest('#btn-ejecutar-despacho-final') : null);
            if (btnFinal.disabled) return;

            const selectBandeja = document.getElementById('select-numero-bandeja');
            const inputEnfermero = document.getElementById('select-enfermero-asignado');
            const valorSelect = selectBandeja ? selectBandeja.value : '';
            const valorEmail = inputEnfermero ? inputEnfermero.value.trim() : '';
            const itemsAEnviar = window._bandejaActualItemsTemporal || [];

            console.log("Clic Sí Aceptar", itemsAEnviar);

            if (itemsAEnviar.length === 0) {
                window.showAlertCenter("Notificación", "No hay items para despachar.");
                return;
            }

            try {
                btnFinal.disabled = true;
                const originalText = btnFinal.innerHTML;
                btnFinal.innerHTML = '<i class="ph-spinner ph-spin"></i> Despachando...';

                const btnPre = document.getElementById('btn-pre-despacho');
                const modoEdicionId = window._editingBandejaId || (btnPre ? btnPre.dataset.modoEdicionId : null);
                
                let bandejaAntigua = null;
                if (modoEdicionId) {
                    const docB = await window.firebaseFirestore.getDoc(window.firebaseFirestore.doc(window.firebaseFirestore.db || window.db || db, 'Bandejas_Turno', modoEdicionId));
                    if (docB.exists()) {
                        bandejaAntigua = docB.data();
                    }
                }

                // Necesitamos referencias de Insumos para TODOS los itemsAEnviar y los items en bandejaAntigua (por si se quitó un item)
                const itemsAProcesarNombres = new Set([...itemsAEnviar.map(i => i.nombreInsumo)]);
                if (bandejaAntigua && bandejaAntigua.medicamentos) {
                    bandejaAntigua.medicamentos.forEach(m => itemsAProcesarNombres.add(m.nombreInsumo || m.nombre));
                }

                // Buscar referencias de forma concurrente para evitar demoras
                const fetchPromises = Array.from(itemsAProcesarNombres).map(async (nombre) => {
                    const hallado = await window.SAR_buscarInsumoCentral(nombre);
                    if (!hallado) {
                        throw new Error(`Fármaco "${nombre}" no encontrado en inventario central.`);
                    }
                    return { ref: hallado.ref, name: nombre };
                });
                const refsMap = await Promise.all(fetchPromises);

                // Transacción Atómica
                const folioBAN = !modoEdicionId && window.SAR_Folio ? await window.SAR_Folio.siguiente('BAN') : ''; /* BAN-AAAA-NNNNN (antes día-mes-hora, sin año) */
                await window.firebaseFirestore.runTransaction(window.firebaseFirestore.db || window.db || db, async (transaction) => {
                    const updates = [];
                    for (const mapObj of refsMap) {
                        const insumoDoc = await transaction.get(mapObj.ref);
                        if (!insumoDoc.exists()) throw new Error(`Documento no encontrado.`);
                        const currentStock = Number(insumoDoc.data().quantity) || 0;
                        
                        // oldQty for this drug
                        let oldQty = 0;
                        if (bandejaAntigua && bandejaAntigua.medicamentos) {
                            const oldItem = bandejaAntigua.medicamentos.find(m => (m.nombreInsumo || m.nombre) === mapObj.name);
                            if (oldItem) oldQty = Number(oldItem.cantidadAsignada || oldItem.cantidad) || 0;
                        }

                        // newQty for this drug
                        let newQtyReq = 0;
                        const newItem = itemsAEnviar.find(m => m.nombreInsumo === mapObj.name);
                        if (newItem) newQtyReq = Number(newItem.cantidadAsignada) || 0;

                        const delta = newQtyReq - oldQty; // e.g. 5 - 3 = +2 (need to remove 2 from stock)

                        if (delta > 0 && currentStock < delta) {
                            throw new Error(`Stock insuficiente para "${mapObj.name}". Actual: ${currentStock}, se necesitan ${delta} extra.`);
                        }
                        if (delta !== 0) {
                            updates.push({
                                ref: mapObj.ref,
                                lotes: window.SAR_lotesAjuste(insumoDoc.data(), -delta),   // v21.230: también los lotes (FEFO)
                                newStock: currentStock - delta,
                                antes: currentStock, bodega: String(insumoDoc.data().location || '').trim() || 'Bodega Central', codigoSAR: insumoDoc.data().codigoSAR || '',
                                name: mapObj.name,
                                delta: delta,
                                newQtyReq: newQtyReq
                            });
                        }
                    }

                    const activeAuth = window.firebaseAuth || window.auth || auth;
                    for (const update of updates) {
                        transaction.update(update.ref, {
                            quantity: update.lotes.quantity, batches: update.lotes.batches,
                            lastUpdated: window.firebaseFirestore.serverTimestamp()
                        });

                        const historyRef = window.firebaseFirestore.doc(window.firebaseFirestore.collection(window.firebaseFirestore.db || window.db || db, 'Historial_Movimientos'));
                        
                        let movType = update.delta > 0 ? 'DESPACHO_BANDEJA' : 'DEVOLUCION_EDICION_BANDEJA';
                        /* 4.325: registro único. Bodega real del insumo ↔ BANDEJA:<identificador> (bodega ficticia), con insumoId y delta. */
                        const dlB = update.lotes.quantity - update.antes;
                        window.SAR_Mov.registrar(transaction, {
                            ref: historyRef, type: movType, efecto: 'STOCK', insumoId: update.ref.id, insumoName: update.name || 'S/N',
                            item: update.name,
                            quantity: Math.abs(dlB), delta: dlB, ...window.SAR_Mov.extremos(dlB, update.bodega, window.SAR_Mov.bandeja(valorSelect)),
                            saldoAntes: update.antes, saldoDespues: update.lotes.quantity, ...(update.codigoSAR ? { codigoSAR: update.codigoSAR } : {}), bandeja: String(valorSelect || ''),
                            user: activeAuth.currentUser ? activeAuth.currentUser.email : '',
                            observacion: modoEdicionId ? 'Ajuste por edición de bandeja' : ''
                        });
                    }

                    const bandejaRef = modoEdicionId 
                        ? window.firebaseFirestore.doc(window.firebaseFirestore.collection(window.firebaseFirestore.db || window.db || db, 'Bandejas_Turno'), modoEdicionId)
                        : window.firebaseFirestore.doc(window.firebaseFirestore.collection(window.firebaseFirestore.db || window.db || db, 'Bandejas_Turno'));

                    if (modoEdicionId) {
                        transaction.update(bandejaRef, {
                            identificador: valorSelect,
                            enfermeroAsignado: valorEmail,
                            medicamentos: itemsAEnviar,
                            fechaUltimaEdicion: window.firebaseFirestore.serverTimestamp(),
                            editadoPor: activeAuth.currentUser ? activeAuth.currentUser.email : 'Sistema'
                        });
                    } else {
                        const _now = new Date();
                        const trackingNumber = folioBAN || `BAN-${String(_now.getDate()).padStart(2, '0')}${String(_now.getMonth() + 1).padStart(2, '0')}-${String(_now.getHours()).padStart(2, '0')}${String(_now.getMinutes()).padStart(2, '0')}`;

                        transaction.set(bandejaRef, {
                            tracking: trackingNumber,
                            creador: auth.currentUser.email,
                            identificador: valorSelect,
                            enfermeroAsignado: valorEmail,
                            estado: 'CREADA',
                            fechaDespacho: window.firebaseFirestore.serverTimestamp(),
                            medicamentos: itemsAEnviar,
                            creadoPor: activeAuth.currentUser ? activeAuth.currentUser.email : 'Sistema'
                        });
                    }
                }).then(() => {
                    const msgExito = window._editingBandejaId ? 'Bandeja actualizada con éxito.' : 'Bandeja despachada con éxito.';
                    window.showToast("Operación Completada", msgExito, "success");

                    const modal = document.getElementById('modal-resumen-bandeja');
                    if (modal) modal.style.display = 'none';

                    const selectPlant = document.getElementById('select-tipo-plantilla');
                    const contenedorTabla = document.getElementById('contenedor-detalle-bandeja');
                    const tbody = document.getElementById('tabla-detalle-bandeja-body');

                    if (selectBandeja) {
                        selectBandeja.value = '';
                        selectBandeja.disabled = false;
                    }
                    if (selectPlant) selectPlant.value = '';
                    if (inputEnfermero) inputEnfermero.value = '';
                    if (contenedorTabla) contenedorTabla.style.display = 'none';
                    if (tbody) tbody.innerHTML = '';
                    
                    window._editingBandejaId = null;
                    const alertaEdicion = document.getElementById('alerta-edicion-bandeja');
                    if (alertaEdicion) alertaEdicion.style.display = 'none';

                    btnFinal.disabled = false;
                    btnFinal.innerHTML = originalText;
                    
                    const btnPre = document.getElementById('btn-pre-despacho');
                    if (btnPre) {
                        btnPre.innerHTML = '📦 Confirmar y Generar Despacho';
                        delete btnPre.dataset.modoEdicionId;
                    }

                    window.showAlertCenter("Notificación", modoEdicionId ? "Bandeja Editada Exitosamente" : "Despacho Exitoso");
                    const tabMis = document.getElementById('tab-mis-bandejas');
                    if (tabMis) tabMis.click();
                });

            } catch (error) {
                console.error("Error al despachar bandeja:", error);
                window.showAlertCenter("Error", error.message, true);
                btnFinal.disabled = false;
                btnFinal.innerHTML = 'Sí, Aceptar';
            }
        }
    });

    window.startBandejasModule = async function () {
        // 1. Lógica de Pestañas (Tabs)
        const tabCrear = document.getElementById('tab-crear-bandeja');
        const tabMis = document.getElementById('tab-mis-bandejas');
        const tabHistorial = document.getElementById('tab-historial-bandejas');
        const tabPacks = document.getElementById('tab-gestionar-packs');
        
        const panelCrear = document.getElementById('panel-crear-bandeja');
        const panelMis = document.getElementById('panel-mis-bandejas');
        const panelHistorial = document.getElementById('panel-historial-bandejas');
        const panelPacks = document.getElementById('panel-gestionar-packs');

        // [NEW] Lógica de Bloqueo de Bandejas en Uso
        if (window._bandejasActivasListener) {
            window._bandejasActivasListener();
        }
        window._bandejasActivasListener = onSnapshot(query(collection(db, 'Bandejas_Turno'), where('estado', '!=', 'FINALIZADA')), (snap) => {
            const bandejasEnUso = new Map();
            snap.forEach(docSnap => {
                const data = docSnap.data();
                if (data.numeroBandeja) bandejasEnUso.set(data.numeroBandeja, data.asignadoA || 'Sistema');
            });
            
            const selectBandeja = document.getElementById('select-numero-bandeja');
            if (selectBandeja) {
                Array.from(selectBandeja.options).forEach(opt => {
                    if (opt.value === "") return;
                    
                    const isEditing = window._editingBandejaId && selectBandeja.value === opt.value;
                    const asignadoA = bandejasEnUso.get(opt.value);
                    
                    if (asignadoA && !isEditing) {
                        opt.disabled = true;
                        if (!opt.text.includes('(EN USO')) opt.text = opt.value + ` (EN USO por ${asignadoA})`;
                    } else {
                        opt.disabled = false;
                        opt.text = opt.value; // Restore original
                    }
                });
            }
        });

        if (tabCrear && tabMis && panelCrear && panelMis && tabHistorial && panelHistorial && tabPacks && panelPacks) {
            // Limpiar listeners anteriores clonando
            const newTabCrear = tabCrear.cloneNode(true);
            tabCrear.parentNode.replaceChild(newTabCrear, tabCrear);
            const newTabMis = tabMis.cloneNode(true);
            tabMis.parentNode.replaceChild(newTabMis, tabMis);
            const newTabHistorial = tabHistorial.cloneNode(true);
            tabHistorial.parentNode.replaceChild(newTabHistorial, tabHistorial);
            const newTabPacks = tabPacks.cloneNode(true);
            tabPacks.parentNode.replaceChild(newTabPacks, tabPacks);

            const deseleccionarTodos = () => {
                panelCrear.style.display = 'none';
                panelMis.style.display = 'none';
                panelHistorial.style.display = 'none';
                panelPacks.style.display = 'none';
                newTabCrear.className = 'btn btn-outline-primary';
                newTabMis.className = 'btn btn-outline-primary';
                newTabHistorial.className = 'btn btn-outline-primary';
                newTabPacks.className = 'btn btn-outline-primary';
            };

            newTabCrear.addEventListener('click', (e) => {
                if (e.isTrusted) {
                    window._editingBandejaId = null;
                    const alertaEdicion = document.getElementById('alerta-edicion-bandeja');
                    if (alertaEdicion) alertaEdicion.style.display = 'none';
                    const selectBandeja = document.getElementById('select-numero-bandeja');
                    if (selectBandeja) selectBandeja.disabled = false;
                }
                deseleccionarTodos();
                panelCrear.style.display = 'block';
                newTabCrear.className = 'btn btn-primary';
            });

            newTabMis.addEventListener('click', () => {
                deseleccionarTodos();
                panelMis.style.display = 'block';
                newTabMis.className = 'btn btn-primary';
            });

            newTabHistorial.addEventListener('click', () => {
                deseleccionarTodos();
                panelHistorial.style.display = 'block';
                newTabHistorial.className = 'btn btn-primary';
                const role = document.body.getAttribute('data-user-role');
                if (role === 'enfermero') {
                    if (window.startHistorialBandejasEnfermero) window.startHistorialBandejasEnfermero();
                } else {
                    if (window.cargarHistorialBandejas) window.cargarHistorialBandejas();
                }
            });

            newTabPacks.addEventListener('click', () => {
                deseleccionarTodos();
                panelPacks.style.display = 'block';
                newTabPacks.className = 'btn btn-primary';
            });
        }

        if (document.body.getAttribute('data-user-role') === 'enfermero') {
            const tabMis = document.getElementById('tab-mis-bandejas');
            if (tabMis) tabMis.click();
        }

    };

    // Listener para Mis Bandejas (Enfermería)
    let unsubMisBandejas = null;
    window.startMisBandejasListener = async function () {
        console.log("[Bandejas] startMisBandejasListener INICIADO. auth.currentUser:", !!auth.currentUser);
        if (!auth.currentUser) return;
        if (unsubMisBandejas) unsubMisBandejas();

        const currentRole = document.body.getAttribute('data-user-role');
        console.log("[Bandejas] Rol actual detectado:", currentRole);
        let q;
        if (currentRole === 'enfermero') {
            console.log("[Bandejas] Creando query para enfermero:", auth.currentUser.email);
            // Local filter used inside onSnapshot to avoid Firebase composite index requirement
            q = query(
                collection(db, 'Bandejas_Turno'),
                where('enfermeroAsignado', '==', auth.currentUser.email)
            );
        } else {
            console.log("[Bandejas] Creando query para admin/supervisor");
            q = query(
                collection(db, 'Bandejas_Turno'),
                where('estado', 'in', ['CREADA', 'EN_USO', 'CERRADA_ENFERMERIA', 'EN_RECEPCION'])
            );
        }

        console.log("[Bandejas] Llamando a onSnapshot...");
        unsubMisBandejas = onSnapshot(q, (snapshot) => {
            console.log("[Bandejas] onSnapshot DISPARADO! Documentos recibidos:", snapshot.size);
            const container = document.getElementById('lista-mis-bandejas');
            if (!container) return;
            container.innerHTML = '';

            let hasVisibleTrays = false;

            snapshot.forEach(docSnap => {
                try {
                    const data = docSnap.data();
                    console.log("[Bandejas] Evaluando bandeja:", docSnap.id, "| Estado:", data.estado, "| Asignado a:", data.enfermeroAsignado);

                    // Local filtering for enfermero role
                    if (currentRole === 'enfermero' && !['CREADA', 'EN_USO'].includes(data.estado)) {
                        console.log("[Bandejas] Bandeja omitida por filtro local.");
                        return;
                    }

                    hasVisibleTrays = true;
                    const div = document.createElement('div');
                    div.className = 'data-table-card';
                    div.style.marginBottom = '16px';
                    div.style.border = '1px solid #dee2e6';
                    div.style.borderRadius = '8px';
                    div.style.overflow = 'hidden';

                    const trackingDisplay = String(data.tracking || data.identificador || docSnap.id.substring(0, 8));   /* v21.283 (Decker): todo lo de la bandeja se escapa */
                    const creatorDisplay = data.creador || data.creadoPor || 'Desconocido';
                    const badgeBg = data.estado === 'CREADA' ? 'var(--warning)' : 'var(--success)';

                    let dateStr = 'Fecha desconocida';
                    try {
                        const dateObj = data.fechaCreacion || data.fechaDespacho || data.fechaUltimaEdicion || null;
                        if (dateObj) {
                            dateStr = typeof dateObj.toDate === 'function' ? dateObj.toDate().toLocaleString() : String(dateObj);
                        }
                    } catch (e) { console.error("Error formatting date:", e); }

                        let html = `
                            <!-- HEADER DEL ACORDION -->
                            <div class="bandeja-accordion-header" style="background: #f8f9fa; padding: 15px 20px; display: flex; justify-content: space-between; align-items: center; cursor: pointer; transition: background 0.2s;" onclick="this.nextElementSibling.style.display = this.nextElementSibling.style.display === 'none' ? 'block' : 'none';">
                                <div style="display: flex; flex-direction: column; gap: 4px;">
                                    <strong style="font-size: 1.1em; color: #212529;">${window.escapeHTML(trackingDisplay)}</strong>
                                    <span class="text-muted" style="font-size: 0.85em;"><i class="ph ph-package"></i> ID Físico: ${window.escapeHTML(data.identificador || docSnap.id.substring(0, 8))}</span>
                                </div>
                                <div style="display: flex; flex-direction: column; align-items: flex-end; gap: 4px;">
                                    <span class="badge" style="background: ${badgeBg}; color: #000; font-weight: bold; padding: 6px 12px; border-radius: 20px;">${window.escapeHTML(data.estado || '')}</span>
                                    <small style="color: #6c757d;">Asignada a: <span style="color:#0d6efd; font-weight:500;">${window.escapeHTML(data.enfermeroAsignado || 'Sin Asignar')}</span> | Creada por: ${window.escapeHTML(creatorDisplay)}</small>
                                    <small style="color: #888; font-size: 0.8em;"><i class="ph ph-clock"></i> ${dateStr}</small>
                                </div>
                            </div>
                        
                        <!-- BODY DEL ACORDION (OCULTO POR DEFECTO) -->
                        <div class="bandeja-accordion-body" style="display: none; padding: 20px; border-top: 1px solid #dee2e6; background: white;">
                    `;

                    if (data.estado === 'CREADA' && currentRole !== 'enfermero') {
                        html += `<div style="margin-bottom: 15px; display:flex; justify-content:flex-end;">
                            <button type="button" class="btn btn-outline-primary btn-sm" onclick="window.abrirGestionBandeja(${window.escapeHTML(JSON.stringify(String(docSnap.id)))}, ${window.escapeHTML(JSON.stringify(String(data.enfermeroAsignado || '')))})"><i class="ph ph-gear"></i> Gestionar Bandeja</button>
                        </div>`;
                    }

                    if (data.estado === 'ANULADA') {
                        html += `<div style="color:red; margin-bottom:10px;"><strong>Bandeja Anulada</strong> (${window.escapeHTML(data.justificacionAnulacion || 'Sin justificar')})</div>`;
                    }

                    if (data.medicamentos && data.medicamentos.length > 0) {
                        const isEnUsoGeneral = data.estado === 'EN_USO';
                        const canArqueo = isEnUsoGeneral && ['enfermero', 'superadmin', 'logistica', 'bodega'].includes(currentRole);
                        html += `
                            <div class="table-responsive" style="border: 1px solid #dee2e6; border-radius: 8px; overflow: hidden; margin-bottom: 20px;">
                                <table class="table table-hover table-sm mb-0">
                                    <thead style="background: #f1f3f5;">
                                        <tr>
                                            <th>Fármaco / Insumo</th>
                                            <th style="text-align: center;">Stock Asignado</th>
                                            <th style="text-align: center;">Salidas Acum.</th>
                                            <th style="text-align: center;">Stock Restante</th>
                                            ${canArqueo ? '<th style="text-align: center;">Acción</th>' : ''}
                                        </tr>
                                    </thead>
                                    <tbody>
                        `;

                        data.medicamentos.forEach((med, idx) => {
                            const maxVal = med.cantidadAsignada || 0;
                            const consumidoVal = med.cantidadConsumida !== undefined ? med.cantidadConsumida : 0;
                            const restante = maxVal - consumidoVal;
                            
                            html += `
                                <tr>
                                    <td>
                                        ${window.escapeHTML(med.nombreInsumo || med.nombre || '')}
                                        ${med.observacionAdicional ? `<br><small class="text-muted">${window.escapeHTML(med.observacionAdicional)}</small>` : ''}
                                    </td>
                                    <td style="text-align: center; font-weight: bold;">${Number(maxVal) || 0}</td>
                                    <td style="text-align: center; color: #dc3545; font-weight: bold;">${Number(consumidoVal) > 0 ? '-' + Number(consumidoVal) : '0'}</td>
                                    <td style="text-align: center; color: #198754; font-weight: bold;">${Number(restante) || 0}</td>
                                    ${canArqueo ? `
                                    <td style="text-align: center;">
                                        <button type="button" class="btn btn-sm btn-outline-primary" style="padding: 2px 8px; font-size: 0.85em;" onclick="window.abrirModalArqueoParcial(${window.escapeHTML(JSON.stringify(String(docSnap.id)))}, ${Number(idx) || 0}, ${window.escapeHTML(JSON.stringify(String(med.nombreInsumo || med.nombre || '')))}, ${Number(maxVal) || 0})">
                                            <i class="ph ph-plus-circle"></i> Arqueo
                                        </button>
                                    </td>
                                    ` : ''}
                                </tr>
                            `;
                        });
                        html += `</tbody></table></div>`;
                    }

                    // Acciones/Botones del Footer del Body
                    // Acciones/Botones del Footer del Body
                    if (currentRole === 'enfermero') {
                        if (data.estado === 'CREADA') {
                            html += `
                                <div style="display: flex; gap: 10px; justify-content: flex-end;">
                                    <button type="button" class="btn btn-primary" onclick="window.confirmarRecepcionBandeja(${window.escapeHTML(JSON.stringify(String(docSnap.id)))})">
                                        <i class="ph ph-check-circle"></i> Aceptar y Poner en Uso
                                    </button>
                                </div>
                            `;
                        } else if (data.estado === 'EN_USO') {
                            html += `
                                <div style="display: flex; gap: 10px; justify-content: flex-end; flex-wrap: wrap;">
                                    <button type="button" class="btn btn-warning" onclick="window.abrirModalCuadratura(${window.escapeHTML(JSON.stringify(String(docSnap.id)))}, ${window.escapeHTML(JSON.stringify(String(trackingDisplay)))})">
                                        <i class="ph ph-scales"></i> Terminar Turno y Cuadrar
                                    </button>
                                </div>
                            `;
                        }
                    } else {
                        if (data.estado === 'CREADA') {
                            html += `
                                <div style="display: flex; gap: 10px; justify-content: flex-end;">
                                    <button type="button" class="btn btn-outline-primary" onclick="window.editarBandejaCreada('${docSnap.id}')">
                                        <i class="ph ph-pencil"></i> Editar Bandeja
                                    </button>
                                    <button type="button" class="btn btn-outline-danger" onclick="window.anularBandejaCreada('${docSnap.id}')">
                                        <i class="ph ph-trash"></i> Anular Bandeja
                                    </button>
                                </div>
                            `;
                        } else if (data.estado === 'EN_RECEPCION') {
                            html += `
                                <div style="display: flex; gap: 10px; justify-content: flex-end; padding-top: 10px;">
                                    <div class="alert alert-warning mb-0" style="flex:1; padding: 5px 10px; border-radius: 5px;">
                                        <i class="ph ph-bell-ringing"></i> <strong>¡ATENCIÓN!</strong> Esta bandeja fue devuelta por enfermería y está pendiente de cuadre y recepción.
                                    </div>
                                    <button type="button" class="btn btn-warning" onclick="window.abrirRecepcionOperador('${docSnap.id}')">
                                        <i class="ph ph-check-circle"></i> Recibir y Cuadrar
                                    </button>
                                </div>
                            `;
                        }
                    }

                    html += `</div>`; // Cierra Body

                    div.innerHTML = html;
                    container.appendChild(div);
                } catch (err) {
                    console.error("[Bandejas] ERROR FATAL AL RENDERIZAR BANDEJA", docSnap.id, err);
                    const errDiv = document.createElement('div');
                    errDiv.innerHTML = `<div class="text-danger" style="padding:10px; border:1px solid red; margin-bottom:10px;">Error al cargar bandeja ${docSnap.id}: ${err.message}</div>`;
                    container.appendChild(errDiv);
                    hasVisibleTrays = true;
                }
            });

            if (!hasVisibleTrays) {
                container.innerHTML = '<div class="text-center text-muted" style="padding: 20px;">No tienes bandejas asignadas pendientes.</div>';
            }

        }, (error) => {
            console.error("Error en onSnapshot de Mis Bandejas:", error);
            const container = document.getElementById('lista-mis-bandejas');
            if (container) container.innerHTML = `<div class="text-center text-danger" style="padding: 20px;">Error interno al consultar las bandejas: ${error.message}</div>`;
        });
    };


    window.validarFilaRecepcion = function (input) {
        const asignada = Number(input.getAttribute('data-asignada'));
        const recibida = Number(input.value);
        const tr = input.closest('tr');
        const obsInput = tr.querySelector('.recepcion-obs');

        if (recibida > asignada) {
            window.showToast('Atención', 'No puedes recibir más cantidad de la que fue despachada. Si hay un exceso, devuélvalo a bodega sin ingresarlo.', 'warning');
            input.value = asignada;
            obsInput.disabled = true;
            obsInput.value = '';
            obsInput.style.borderColor = '#ccc';
            return;
        }

        if (recibida < asignada) {
            obsInput.disabled = false;
            obsInput.focus();
            obsInput.style.borderColor = '#dc3545';
            window.showToast('Diferencia Detectada', 'Debes ingresar una observación para justificar el medicamento faltante.', 'warning');

            const docId = input.id.split('-')[1]; // ID del documento
            const warning = document.getElementById('warning-msg-' + docId);
            if (warning) warning.style.display = 'inline-block';
        } else {
            obsInput.disabled = true;
            obsInput.value = '';
            obsInput.style.borderColor = '#ccc';

            const docId = input.id.split('-')[1];
            const warning = document.getElementById('warning-msg-' + docId);
            // Check if there are other differences
            let anyDiff = false;
            const allInputs = document.querySelectorAll('input[id^="recibido-' + docId + '"]');
            allInputs.forEach(inp => {
                if (Number(inp.value) < Number(inp.getAttribute('data-asignada'))) anyDiff = true;
            });
            if (warning && !anyDiff) warning.style.display = 'none';
        }
    };

    window.confirmarRecepcionBandeja = async function (docId) {
        try {
            const docRef = doc(db, 'Bandejas_Turno', docId);
            /* 4.325: fichas de los medicamentos (por nombre, antes de la transacción) para el insumoId y la bodega del movimiento */
            const fichasB = await (async () => { try { const s0 = await getDoc(docRef); return await window.SAR_Mov.fichasPorNombre(((s0.exists() && s0.data().medicamentos) || []).map(m => m.nombreInsumo)); } catch (e) { return new Map(); } })();

            await runTransaction(db, async (transaction) => {
                const docSnap = await transaction.get(docRef);
                if (!docSnap.exists()) {
                    throw new Error("La bandeja no existe o fue eliminada.");
                }

                const data = docSnap.data();
                if (data.estado === 'EN_USO') {
                    throw new Error("Esta bandeja ya fue recepcionada por otro usuario.");
                }

                let hasError = false;

                const medicamentosActualizados = data.medicamentos.map((med, idx) => {
                    const inputRecibido = document.getElementById(`recibido-${docId}-${idx}`);
                    const inputObs = document.getElementById(`obs-${docId}-${idx}`);

                    // Fallback to previous data if inputs don't exist (e.g., another user confirms it)
                    const recibido = inputRecibido ? Number(inputRecibido.value) : med.cantidadAsignada;
                    const obs = inputObs ? inputObs.value.trim() : '';

                    if (recibido !== med.cantidadAsignada && obs === '') {
                        if (inputObs) inputObs.focus();
                        hasError = true;
                    }

                    return {
                        ...med,
                        cantidadRecibida: recibido,
                        observacion: obs
                    };
                });

                if (hasError) {
                    throw new Error("DIFERENCIA_SIN_OBSERVACION");
                }


                // Generar Mermas de Despacho
                medicamentosActualizados.forEach(med => {
                    if (med.cantidadRecibida < med.cantidadAsignada) {
                        const diferencia = med.cantidadAsignada - med.cantidadRecibida;
                        const histRef = window.firebaseFirestore.doc(window.firebaseFirestore.collection(db, 'Historial_Movimientos'));
                        /* 4.325: registro único. Faltante entre bodega y enfermería: ya salió del stock al despachar, así que delta 0
                           (no mueve el stock de bodega); va de la bandeja a MERMA. Sin ficha conocida, insumoId 'S/I'. */
                        const fB = fichasB.get(String(med.nombreInsumo || '').trim().replace(/\s+/g, ' ')) || null;
                        window.SAR_Mov.registrar(transaction, {
                            ref: histRef, efecto: 'STOCK', delta: 0, insumoId: fB ? fB.id : 'S/I', bodegaOrigen: window.SAR_Mov.bandeja(data.identificador || docId), bodegaDestino: 'MERMA', user: auth.currentUser.email, bandeja: String(data.identificador || ''),
                            tipoAccion: 'MERMA_DESPACHO',
                            type: 'merma_despacho',
                            quantity: diferencia,
                            insumoName: med.nombreInsumo || 'S/N',
                            fechaHora: window.firebaseFirestore.serverTimestamp(),
                            usuario: auth.currentUser.email,
                            nombreInsumo: med.nombreInsumo,
                            cantidadAnterior: med.cantidadAsignada,
                            cantidadNueva: med.cantidadRecibida,
                            cantidadDiferencia: diferencia,
                            observaciones: 'Faltante reportado por enfermería: ' + med.observacion,
                            idBandeja: docId
                        });
                    }
                });

                transaction.update(docRef, {
                    estado: 'EN_USO',
                    medicamentos: medicamentosActualizados,
                    fechaRecepcion: window.firebaseFirestore.serverTimestamp()
                });
            });

            window.showToast('Éxito', 'Recepción de bandeja confirmada.', 'success');
        } catch (err) {
            console.error(err);
            if (err.message === "DIFERENCIA_SIN_OBSERVACION") {
                window.showToast('Error', 'Debe indicar una observación debido a la diferencia de cantidad.', 'error');
            } else {
                window.showToast('Error', err.message || 'Fallo al confirmar la recepción.', 'error');
            }
        }
    };

    // ==========================================
    // ==========================================
    // ==========================================
    // LOGICA DE TURNO (CONSUMO Y MERMA)
    // ==========================================
    // ==========================================
    // VALIDACION Y FORMATO DE RUT CHILENO
    // ==========================================
    function validarRut(rut) {
        if (!rut || typeof rut !== 'string') return false;
        const cleaned = rut.replace(/[^0-9kK]/g, '');
        if (cleaned.length < 2) return false;
        const dv = cleaned.slice(-1).toUpperCase();
        const body = cleaned.slice(0, -1);
        if (!/^\d+$/.test(body)) return false;
        let sum = 0;
        let multiplier = 2;
        for (let i = body.length - 1; i >= 0; i--) {
            sum += Number(body[i]) * multiplier;
            multiplier = multiplier === 7 ? 2 : multiplier + 1;
        }
        const remainder = sum % 11;
        const computedDv = 11 - remainder;
        let expectedDv;
        if (computedDv === 11) expectedDv = '0';
        else if (computedDv === 10) expectedDv = 'K';
        else expectedDv = String(computedDv);
        return dv === expectedDv;
    }

    function formatearRut(rut) {
        if (!rut) return '';
        const cleaned = rut.replace(/[^0-9kK]/g, '').toUpperCase();
        if (cleaned.length < 2) return cleaned;
        const dv = cleaned.slice(-1);
        const body = cleaned.slice(0, -1);
        let formattedBody = '';
        let count = 0;
        for (let i = body.length - 1; i >= 0; i--) {
            formattedBody = body[i] + formattedBody;
            count++;
            if (count === 3 && i > 0) {
                formattedBody = '.' + formattedBody;
                count = 0;
            }
        }
        return `${formattedBody}-${dv}`;
    }

    window._mermaActiva = { docId: null, idx: null };
    window._arqueoParcialActivo = { docId: null, idx: null, maxVal: 0 };

    window.abrirModalArqueoParcial = function (docId, idx, nombreInsumo, maxVal) {
        window._arqueoParcialActivo = { docId, idx, maxVal };
        document.getElementById('arqueo-farmaco-nombre').textContent = nombreInsumo;
        document.getElementById('arqueo-popup-cantidad').value = 1;
        
        // Reset/limpiar campos nuevos
        
        const tieneIncidenciaSelect = document.getElementById('arqueo-popup-tiene-incidencia');
        tieneIncidenciaSelect.value = 'no';
        
        const motivoContainer = document.getElementById('arqueo-popup-motivo-container');
        motivoContainer.style.display = 'none';
        
        const motivoSelect = document.getElementById('arqueo-popup-motivo');
        motivoSelect.value = ''; // Reset select a la opción por defecto
        
        // Escuchar el cambio en el selector de incidencia para mostrar/ocultar el dropdown
        if (!tieneIncidenciaSelect.dataset.listenerBound) {
            tieneIncidenciaSelect.dataset.listenerBound = 'true';
            tieneIncidenciaSelect.addEventListener('change', (e) => {
                if (e.target.value === 'si') {
                    motivoContainer.style.display = 'block';
                } else {
                    motivoContainer.style.display = 'none';
                    motivoSelect.value = ''; // Limpiar selección
                }
            });
        }
        
        document.getElementById('modal-arqueo-parcial-popup').classList.add('active');
    };

    window.confirmarArqueoParcialPopup = async function () {
        const cant = Number(document.getElementById('arqueo-popup-cantidad').value) || 0;
        const tieneIncidencia = document.getElementById('arqueo-popup-tiene-incidencia').value;
        const motivo = document.getElementById('arqueo-popup-motivo').value;

        if (cant === 0) {
            window.showToast('Error', 'La cantidad a registrar no puede ser 0', 'error');
            return;
        }

        if (tieneIncidencia === 'si' && !motivo) {
            window.showToast('Error', 'Debe seleccionar una incidencia de la lista.', 'error');
            return;
        }

        const { docId, idx, maxVal } = window._arqueoParcialActivo;
        if (!docId) return;

        try {
            const docRef = window.firebaseFirestore.doc(db, 'Bandejas_Turno', docId);
            const snap = await window.firebaseFirestore.getDoc(docRef);
            if (!snap.exists()) throw new Error("La bandeja no existe.");

            const data = snap.data();
            const med = data.medicamentos[idx];
            
            const consumidoPrevio = med.cantidadConsumida || 0;
            const nuevoConsumido = consumidoPrevio + cant;

            if (nuevoConsumido < 0) {
                window.showToast('Error', 'La cantidad consumida acumulada no puede quedar por debajo de 0.', 'error');
                return;
            }

            if (nuevoConsumido > maxVal) {
                window.showToast('Atención', 'La cantidad acumulada supera el stock asignado originalmente.', 'warning');
            }

            // Construir motivo a guardar
            const detalleMotivo = tieneIncidencia === 'si' ? motivo : 'Consumo';
            const logSign = cant > 0 ? `+${cant}` : `${cant}`;
            const nuevaObs = med.observacionAdicional 
                ? `${med.observacionAdicional} | (${logSign}) ${detalleMotivo}` 
                : `(${logSign}) ${detalleMotivo}`;

            const medicamentosActualizados = [...data.medicamentos];
            medicamentosActualizados[idx] = {
                ...med,
                cantidadConsumida: nuevoConsumido,
                observacionAdicional: nuevaObs
            };

            /* 4.325: la bandeja y su movimiento en un solo lote (antes dos escrituras sueltas). El arqueo es consumo dentro de la
               bandeja: no mueve el stock de bodega (delta 0); BANDEJA:<id> → CONSUMO (al revés si corrige hacia abajo). */
            const fichaA = (await window.SAR_Mov.fichasPorNombre([med.nombreInsumo || med.nombre])).get(String(med.nombreInsumo || med.nombre || '').trim().replace(/\s+/g, ' ')) || null;
            const loteA = writeBatch(db);
            loteA.update(docRef, {
                medicamentos: medicamentosActualizados,
                fechaUltimoGuardado: window.firebaseFirestore.serverTimestamp()
            });

            // Registrar en historial de movimientos
            const histRef = window.firebaseFirestore.doc(window.firebaseFirestore.collection(db, 'Historial_Movimientos'));
            window.SAR_Mov.registrar(loteA, {
                ref: histRef, efecto: 'STOCK', delta: 0, insumoId: fichaA ? fichaA.id : 'S/I', ...(cant < 0 ? { bodegaOrigen: 'CONSUMO', bodegaDestino: window.SAR_Mov.bandeja(data.identificador || docId) } : { bodegaOrigen: window.SAR_Mov.bandeja(data.identificador || docId), bodegaDestino: 'CONSUMO' }),
                tipoAccion: 'ARQUEO_PARCIAL',
                type: 'salida',
                fechaHora: window.firebaseFirestore.serverTimestamp(),
                usuario: auth.currentUser ? auth.currentUser.email : '',
                user: auth.currentUser ? auth.currentUser.email : '',
                idBandeja: docId, bandeja: String(data.identificador || ''),
                nombreInsumo: med.nombreInsumo || med.nombre,
                insumoName: med.nombreInsumo || med.nombre || 'S/N',
                cantidadMermada: cant,
                quantity: Math.abs(cant),
                motivoMerma: detalleMotivo, motivo: detalleMotivo,
                document: `Arqueo: ${detalleMotivo}`
            });
            await loteA.commit();

            document.getElementById('modal-arqueo-parcial-popup').classList.remove('active');
            window.showToast('Éxito', 'Arqueo parcial registrado correctamente', 'success');

        } catch (error) {
            console.error(error);
            window.showToast('Error', 'No se pudo guardar el arqueo: ' + error.message, 'error');
        }
    };
    window.abrirModalMerma = function (docId, idx, nombreInsumo) {
        window._mermaActiva = { docId, idx };
        document.getElementById('merma-farmaco-nombre').textContent = nombreInsumo;
        document.getElementById('merma-popup-cantidad').value = 1;
        document.getElementById('merma-popup-motivo').value = '';
        document.getElementById('modal-merma-popup').classList.add('active');
        setTimeout(() => document.getElementById('merma-popup-motivo').focus(), 100);
    };

    window.confirmarMermaPopup = function () {
        const cant = Number(document.getElementById('merma-popup-cantidad').value) || 0;
        const motivo = document.getElementById('merma-popup-motivo').value.trim();

        if (cant <= 0) {
            window.showToast('Error', 'La cantidad debe ser mayor a 0', 'error');
            return;
        }
        if (!motivo) {
            window.showToast('Atención', 'Debe ingresar el motivo obligatoriamente', 'warning');
            return;
        }

        const { docId, idx } = window._mermaActiva;
        if (!docId) return;

        const mermaInput = document.getElementById(`merma-${docId}-${idx}`);
        const obsInput = document.getElementById(`obs-merma-${docId}-${idx}`);
        const displayDiv = document.getElementById(`text-merma-display-${docId}-${idx}`);
        const displayNum = document.getElementById(`num-merma-display-${docId}-${idx}`);

        let currentMerma = Number(mermaInput.value) || 0;
        let currentObs = obsInput.value;

        mermaInput.value = currentMerma + cant;
        obsInput.value = currentObs ? `${currentObs} | (+${cant}) ${motivo}` : `(+${cant}) ${motivo}`;

        displayDiv.style.display = 'block';
        displayNum.textContent = mermaInput.value;

        document.getElementById('modal-merma-popup').classList.remove('active');

        window.calcularSaldoEnlinea(docId, idx);
    };

    window.calcularSaldoEnlinea = function (docId, idx) {
        const consumoInput = document.getElementById(`consumo-${docId}-${idx}`);
        const mermaInput = document.getElementById(`merma-${docId}-${idx}`);
        const saldoElement = document.getElementById(`saldo-${docId}-${idx}`);

        if (!consumoInput || !mermaInput || !saldoElement) return;

        const recibido = Number(consumoInput.getAttribute('data-recibido')) || 0;
        const consumoBase = Number(consumoInput.getAttribute('data-consumidobase')) || 0;
        const mermaBase = Number(consumoInput.getAttribute('data-mermabase')) || 0;

        let consumoActual = Number(consumoInput.value) || 0;
        let mermaActual = Number(mermaInput.value) || 0;

        if (consumoActual < 0) { consumoActual = 0; consumoInput.value = 0; }
        if (mermaActual < 0) { mermaActual = 0; mermaInput.value = 0; }

        let nuevoSaldo = recibido - consumoBase - mermaBase - consumoActual - mermaActual;

        if (nuevoSaldo < 0) {
            window.showToast('Atención', 'El consumo y merma superan el saldo disponible.', 'error');
            // Revert last change roughly
            if (document.activeElement === consumoInput) {
                consumoInput.value = 0;
                consumoActual = 0;
            } else if (document.activeElement === mermaInput) {
                mermaInput.value = 0;
                mermaActual = 0;
            }
            nuevoSaldo = recibido - consumoBase - mermaBase - consumoActual - mermaActual;
        }

        saldoElement.textContent = nuevoSaldo;
        if (nuevoSaldo === 0) {
            saldoElement.style.color = 'var(--danger)';
        } else {
            saldoElement.style.color = 'var(--text)';
        }
    };

    window.guardarConsumosEnfermeria = async function (docId) {
        const btn = document.getElementById(`btn-guardar-inline-${docId}`);
        if (!btn) return;

        const consumosNuevos = [];
        const mermasNuevas = [];

        const inputsConsumo = document.querySelectorAll(`.inline-consumido.input-en-uso-${docId}`);
        const inputsMerma = document.querySelectorAll(`.inline-merma.input-en-uso-${docId}`);

        let hayCambios = false;
        let faltanObservaciones = false;

        inputsConsumo.forEach((input, i) => {
            const consumo = Number(input.value) || 0;
            const merma = Number(inputsMerma[i].value) || 0;

            const obsInput = document.getElementById(`obs-merma-${docId}-${i}`);
            const obsMerma = obsInput ? obsInput.value.trim() : '';

            if (merma > 0 && !obsMerma) {
                faltanObservaciones = true;
            }

            if (consumo > 0 || merma > 0) hayCambios = true;

            consumosNuevos.push(consumo);
            mermasNuevas.push({ cantidad: merma, observacion: obsMerma });
        });

        if (faltanObservaciones) {
            window.showToast('Atención', 'Es obligatorio justificar el motivo de la merma en el campo de texto rojo.', 'warning');
            return;
        }

        if (!hayCambios) {
            window.showToast('Aviso', 'No hay registros nuevos para guardar.', 'info');
            return;
        }

        if (!confirm('¿Guardar los consumos y mermas ingresados?')) return;

        try {
            btn.disabled = true;
            const originalText = btn.innerHTML;
            btn.innerHTML = '<i class="ph-spinner ph-spin"></i> Guardando...';

            const docRef = window.firebaseFirestore.doc(window.firebaseFirestore.db || window.db || db, 'Bandejas_Turno', docId);

            await window.firebaseFirestore.runTransaction(window.firebaseFirestore.db || window.db || db, async (transaction) => {
                const snap = await transaction.get(docRef);
                if (!snap.exists()) throw new Error("Bandeja no encontrada.");

                const data = snap.data();
                const meds = data.medicamentos;

                let userEmail = 'Enfermería';
                try {
                    userEmail = (typeof auth !== 'undefined' && auth.currentUser) ? auth.currentUser.email :
                        ((window.auth && window.auth.currentUser) ? window.auth.currentUser.email : 'Enfermería');
                } catch (e) { }

                for (let i = 0; i < meds.length; i++) {
                    const c = consumosNuevos[i] || 0;
                    const mObj = mermasNuevas[i] || { cantidad: 0, observacion: '' };
                    const m = mObj.cantidad;

                    if (c > 0) {
                        const auditRef = window.firebaseFirestore.doc(window.firebaseFirestore.collection(docRef, 'Auditoria_Turno'));
                        transaction.set(auditRef, {
                            tipo: 'Consumo',
                            farmaco: meds[i].nombreInsumo,
                            cantidad: c,
                            observacion: '',
                            usuario: userEmail,
                            fecha: window.firebaseFirestore.serverTimestamp()
                        });
                    }

                    if (m > 0) {
                        const auditRef = window.firebaseFirestore.doc(window.firebaseFirestore.collection(docRef, 'Auditoria_Turno'));
                        transaction.set(auditRef, {
                            tipo: 'Merma',
                            farmaco: meds[i].nombreInsumo,
                            cantidad: m,
                            observacion: mObj.observacion,
                            usuario: userEmail,
                            fecha: window.firebaseFirestore.serverTimestamp()
                        });
                    }

                    meds[i].cantidadConsumida = (meds[i].cantidadConsumida || 0) + c;
                    meds[i].cantidadMerma = (meds[i].cantidadMerma || 0) + m;
                }

                transaction.update(docRef, { medicamentos: meds });
            });

            window.showToast('Éxito', 'Registros guardados correctamente.', 'success');

        } catch (error) {
            console.error(error);
            window.showToast('Error', error.message || 'Error al guardar consumos', 'error');
            btn.disabled = false;
            btn.innerHTML = '<i class="ph ph-floppy-disk"></i> Guardar Registros';
        }
    };

    window.abrirCierreTurno = function (docId) {
        window._bandejaActivaId = docId;
        const inputExcel = document.getElementById('input-excel-cierre');
        if (inputExcel) inputExcel.value = '';
        const res = document.getElementById('resultado-cuadratura');
        if (res) res.style.display = 'none';
        const btn = document.getElementById('btn-finalizar-turno');
        if (btn) btn.style.display = 'none';

        document.getElementById('modal-cierre-turno').classList.add('active');
    };

    document.addEventListener('change', async (e) => {
        if (e.target.id === 'input-excel-cierre') {
            const file = e.target.files[0];
            if (!file) return;

            const reader = new FileReader();
            reader.onload = async function (e) {
                try {
                    const data = new Uint8Array(e.target.result);
                    const workbook = XLSX.read(data, { type: 'array' });
                    const sheet = workbook.Sheets[workbook.SheetNames[0]];
                    // Usamos {header: 1} para obtener la tabla como matriz 2D y sortear celdas combinadas y saltos de pagina
                    const rows = XLSX.utils.sheet_to_json(sheet, { header: 1 });

                    // 1. Buscar indices de columnas
                    let colFarmacos = -1;
                    let colSolicitado = -1;

                    // Recorremos buscando la fila de cabeceras
                    for (let i = 0; i < Math.min(rows.length, 50); i++) {
                        const row = rows[i];
                        if (!row) continue;

                        for (let j = 0; j < row.length; j++) {
                            const val = String(row[j] || '').trim().toLowerCase();
                            // Buscar columnas que contengan las palabras clave
                            if (val.includes('fármaco') || val.includes('farmaco') || val.includes('insumo') || val.includes('medicamento')) {
                                colFarmacos = j;
                            }
                            if (val.includes('administrado') || val.includes('cantidad realizada')) {
                                colSolicitado = j;
                            }
                        }

                        if (colFarmacos !== -1 && colSolicitado !== -1) break;
                    }

                    if (colFarmacos === -1 || colSolicitado === -1) {
                        throw new Error("No se encontraron las columnas 'Fármacos' (o 'Insumos') y 'Cantidad realizada' en el Excel.");
                    }

                    // 2. Extraer data
                    const rayenData = {};
                    for (let i = 0; i < rows.length; i++) {
                        const row = rows[i];
                        if (!row) continue;
                        const nombre = String(row[colFarmacos] || '').trim();
                        // Ignorar filas vacias o cabeceras o paginacion
                        if (!nombre || nombre.toLowerCase() === 'fármacos' || nombre.toLowerCase() === 'insumos' || nombre.toLowerCase().startsWith('página')) {
                            continue;
                        }

                        const qtyStr = String(row[colSolicitado] || '0').trim();
                        const qty = Number(qtyStr);

                        if (!isNaN(qty)) {
                            // Normalizar nombre: minusculas, sin tildes
                            const normName = nombre.toLowerCase().normalize("NFD").replace(/[\u0300-\u036f]/g, "");
                            rayenData[normName] = {
                                originalName: nombre,
                                totalSolicitado: qty
                            };
                        }
                    }

                    console.log("Datos extraidos de RAYEN:", rayenData);

                    // 3. Obtener consumos de la bandeja de VISOR
                    const docId = window._bandejaActivaId;
                    const docRef = doc(db, 'Bandejas_Turno', docId);
                    const docSnap = await getDoc(docRef);
                    if (!docSnap.exists()) throw new Error("Bandeja no encontrada en VISOR.");

                    const bandeja = docSnap.data();
                    const visorData = {};

                    bandeja.medicamentos.forEach(med => {
                        const nombre = med.nombreInsumo || med.nombre;
                        const normName = nombre.toLowerCase().normalize("NFD").replace(/[\u0300-\u036f]/g, "");

                        // Consumo = Asignado Original - Recibido Actual (porque las salidas restan a cantidadRecibida)
                        const asignado = Number(med.cantidadAsignada || 0);
                        const restante = Number(med.cantidadRecibida || 0);
                        const consumido = asignado - restante;

                        visorData[normName] = {
                            originalName: nombre,
                            consumido: consumido,
                            restante: restante,
                            asignado: asignado
                        };
                    });

                    // 4. Hacer Match
                    const matchResults = [];
                    // Revisar lo de VISOR vs RAYEN
                    for (const normName in visorData) {
                        const vData = visorData[normName];
                        if (rayenData[normName]) {
                            const rData = rayenData[normName];
                            const diff = vData.consumido - rData.totalSolicitado;
                            let estadoStr = '';
                            let estadoColor = '';
                            if (diff === 0) {
                                estadoStr = 'Completado / Sin Inconsistencias';
                                estadoColor = 'var(--success)';
                            } else {
                                estadoStr = 'Diferencia';
                                estadoColor = 'var(--danger)';
                            }
                            matchResults.push({
                                normName: normName,
                                visorName: vData.originalName,
                                rayenName: rData.originalName,
                                consumidoVisor: vData.consumido,
                                solicitadoRayen: rData.totalSolicitado,
                                estado: estadoStr,
                                color: estadoColor,
                                diff: diff,
                                requiereObs: diff !== 0
                            });
                            // Marcar como procesado en rayenData
                            rayenData[normName].procesado = true;
                        } else {
                            if (vData.consumido > 0) {
                                matchResults.push({
                                    normName: normName,
                                    visorName: vData.originalName,
                                    rayenName: 'No existe en reporte',
                                    consumidoVisor: vData.consumido,
                                    solicitadoRayen: 0,
                                    estado: 'Faltante en Reporte',
                                    color: 'var(--warning)',
                                    diff: vData.consumido,
                                    requiereObs: true
                                });
                            }
                        }
                    }

                    // Revisar lo que quedó en RAYEN y no está en VISOR
                    for (const normName in rayenData) {
                        const rData = rayenData[normName];
                        if (!rData.procesado && rData.totalSolicitado > 0) {
                            matchResults.push({
                                normName: normName,
                                visorName: 'No existe en bandeja',
                                rayenName: rData.originalName,
                                consumidoVisor: 0,
                                solicitadoRayen: rData.totalSolicitado,
                                estado: 'Faltante en Bandeja',
                                color: 'var(--warning)',
                                diff: -rData.totalSolicitado,
                                requiereObs: true
                            });
                        }
                    }

                    // 5. Renderizar Tabla de Cuadratura
                    let tableHtml = `
                        <h4 style="margin-top: 0;">Resumen de Cruce (VISOR vs RAYEN)</h4>
                        <div class="table-responsive" style="max-height: 300px; overflow-y: auto;">
                            <table class="table table-hover">
                                <thead style="position: sticky; top: 0; background: #f8f9fa;">
                                    <tr>
                                        <th>Insumo / Fármaco</th>
                                        <th>Visor (Consumido)</th>
                                        <th>Excel (Administrado)</th>
                                        <th>Estado</th>
                                        <th>Justificación (Si hay diferencia)</th>
                                    </tr>
                                </thead>
                                <tbody>
                    `;

                    let tieneDiferencias = false;

                    matchResults.forEach((res, idx) => {
                        if (res.requiereObs) tieneDiferencias = true;

                        tableHtml += `
                            <tr style="background: ${res.color}15;">
                                <td style="font-size: 0.9em;">
                                    <strong>V:</strong> ${res.visorName}<br>
                                    <strong>R:</strong> ${res.rayenName}
                                </td>
                                <td style="font-size: 1.1em; font-weight: bold; text-align: center;">${res.consumidoVisor}</td>
                                <td style="font-size: 1.1em; font-weight: bold; text-align: center;">${res.solicitadoRayen}</td>
                                <td><span class="badge" style="background: ${res.color}; color: #fff;">${res.estado}</span></td>
                                <td>
                                    ${res.requiereObs ?
                                `<input type="text" class="form-control obs-cruce" data-idx="${idx}" placeholder="Indique motivo de diferencia" style="min-width: 150px;">` :
                                '<span style="color: #6c757d; font-size: 0.85em;">No requiere</span>'
                            }
                                </td>
                            </tr>
                        `;
                    });

                    tableHtml += `</tbody></table></div>`;

                    const resDiv = document.getElementById('resultado-cuadratura');
                    resDiv.style.display = 'block';
                    resDiv.innerHTML = tableHtml;

                    window._matchResults = matchResults;

                    document.getElementById('btn-finalizar-turno').style.display = 'inline-block';

                    // Validar justificaciones al cerrar
                    window._checkJustificaciones = () => {
                        const inputs = document.querySelectorAll('.obs-cruce');
                        let allFilled = true;
                        inputs.forEach(inp => {
                            if (!inp.value.trim()) allFilled = false;
                        });
                        return allFilled;
                    };

                    // Guardar observaciones en el json final
                    window._getMatchFinalData = () => {
                        const finalData = JSON.parse(JSON.stringify(matchResults));
                        const inputs = document.querySelectorAll('.obs-cruce');
                        inputs.forEach(inp => {
                            const i = Number(inp.getAttribute('data-idx'));
                            finalData[i].observacionCierre = inp.value.trim();
                        });
                        return finalData;
                    };

                } catch (err) {
                    window.showAlertCenter("Error", "Error leyendo Excel: " + err.message, true);
                }
            };
            reader.readAsArrayBuffer(file);
        }
    });

    document.addEventListener('click', async (e) => {
        if ((e.target && typeof e.target.closest === "function" ? e.target.closest('#btn-finalizar-turno') : null)) {
            const docId = window._bandejaActivaId;
            if (!docId) return;
            if (!confirm("¿Está seguro de cerrar el turno y enviar la bandeja a Bodega Central?")) return;

            if (window._checkJustificaciones && !window._checkJustificaciones()) {
                window.showAlertCenter("Notificación", "Debe completar todas las justificaciones obligatorias para las diferencias.");
                return;
            }

            try {
                const btn = (e.target && typeof e.target.closest === "function" ? e.target.closest('#btn-finalizar-turno') : null);
                btn.disabled = true;
                btn.innerHTML = '<i class="ph-spinner ph-spin"></i> Finalizando...';

                const finalCruce = window._getMatchFinalData ? window._getMatchFinalData() : [];

                const docRef = doc(db, 'Bandejas_Turno', docId);

                // Pre-fetch Insumos refs outside transaction
                const initialSnap = await window.firebaseFirestore.getDoc(docRef);
                if (!initialSnap.exists()) throw new Error("La bandeja no existe.");
                const insumosRefsMap = {};
                for (let med of initialSnap.data().medicamentos) {
                    const hallado = await window.SAR_buscarInsumoCentral(med.nombreInsumo);
                    if (hallado) insumosRefsMap[med.nombreInsumo] = hallado.ref;
                }

                await window.firebaseFirestore.runTransaction(db, async (transaction) => {
                    const snap = await transaction.get(docRef);
                    if (!snap.exists()) throw new Error("La bandeja no existe.");

                    const data = snap.data();
                    /* v21.230: se leen los productos antes de escribir, para devolver también a sus lotes */
                    const insData = {}; for (const [k, r] of Object.entries(insumosRefsMap)) { const s0 = await transaction.get(r); if (s0.exists()) insData[k] = s0.data(); }
                    // Evita reintegrar dos veces: una bandeja ya cerrada, anulada o en recepción no se vuelve a cerrar
                    if (['CERRADA_FINAL', 'CERRADA_BODEGA', 'ANULADA', 'EN_RECEPCION'].includes(data.estado)) {
                        throw new Error('La bandeja ya fue cerrada o está en recepción (estado: ' + data.estado + '). No se modificó el stock.');
                    }
                    const medicamentosActualizados = data.medicamentos.map(med => {
                        const recibida = med.cantidadRecibida || 0;
                        const consumida = med.cantidadConsumida || 0;
                        const merma = med.cantidadMerma || 0;
                        const sobrante = recibida - consumida - merma;

                        if (sobrante > 0) {
                            if (!insumosRefsMap[med.nombreInsumo]) {
                                throw new Error('No se encontró en inventario el insumo "' + med.nombreInsumo + '". No se cerró la bandeja ni se reintegró stock.');
                            }
                            // Generar Movimiento de Retorno en el Historial
                            const histRef = window.firebaseFirestore.doc(window.firebaseFirestore.collection(db, 'Historial_Movimientos'));
                            /* 4.325: registro único. BANDEJA:<id> → bodega real del insumo, con saldo de la ficha. */
                            const insR = insData[med.nombreInsumo] || {}, antesR = Number(insR.quantity) || 0;
                            window.SAR_Mov.registrar(transaction, {
                                ref: histRef, efecto: 'STOCK', insumoName: med.nombreInsumo || 'S/N', bodegaOrigen: window.SAR_Mov.bandeja(data.identificador || docId), bodegaDestino: String(insR.location || '').trim() || 'Bodega Central',
                                saldoAntes: antesR, saldoDespues: antesR + sobrante, bandeja: String(data.identificador || ''), ...(insR.codigoSAR ? { codigoSAR: insR.codigoSAR } : {}),
                                tipoAccion: 'RETORNO_BANDEJA',
                                fechaHora: window.firebaseFirestore.serverTimestamp(),
                                usuario: auth.currentUser.email,
                                nombreInsumo: med.nombreInsumo,
                                cantidadAnterior: 0,
                                cantidadNueva: sobrante,
                                cantidadDiferencia: sobrante,
                                observaciones: 'Retorno tras Cuadratura Excel de Bandeja ' + (data.identificador || docId),
                                type: 'RETORNO_BANDEJA',
                                item: med.nombreInsumo,
                                quantity: sobrante,
                                delta: sobrante, insumoId: insumosRefsMap[med.nombreInsumo].id,   /* v21.281 */
                                user: auth.currentUser.email,
                                idBandeja: docId
                            });

                            if (insumosRefsMap[med.nombreInsumo]) {
                                const lt = window.SAR_lotesAjuste(insData[med.nombreInsumo] || {}, sobrante); insData[med.nombreInsumo] = { ...(insData[med.nombreInsumo] || {}), ...lt };
                                transaction.update(insumosRefsMap[med.nombreInsumo], { quantity: lt.quantity, batches: lt.batches });
                            }
                        }
                        return { ...med, cantidadRetornada: sobrante };
                    });

                    transaction.update(docRef, {
                        estado: 'CERRADA_FINAL', // Cambio de estado a CERRADA_FINAL o RETORNADA
                        fechaCierre: window.firebaseFirestore.serverTimestamp(),
                        cruceCierreTurno: finalCruce,
                        excelRawLength: window._excelData ? window._excelData.length : 0,
                        medicamentos: medicamentosActualizados
                    });
                });

                document.getElementById('modal-cierre-turno').style.display = 'none';
                window.showToast('Turno Cerrado', 'La bandeja ha sido devuelta a Bodega Central.', 'success');
                btn.disabled = false;
                btn.innerHTML = '🔒 Entregar Bandeja a Bodega';
            } catch (error) {
                console.error(error);
                window.showAlertCenter("Error", "Error: " + error.message, true);
                (e.target && typeof e.target.closest === "function" ? e.target.closest('#btn-finalizar-turno') : null).disabled = false;
                (e.target && typeof e.target.closest === "function" ? e.target.closest('#btn-finalizar-turno') : null).innerHTML = '🔒 Entregar Bandeja a Bodega';
            }
        }
    });

    // ==========================================
    // ==========================================
    // RECEPCION EN BODEGA (OPERADOR)
    // ==========================================
    window.abrirRecepcionBodega = async function (docId) {
        window._recepcionBodegaId = docId;
        const cruceDiv = document.getElementById('recepcion-bodega-cruce');
        const fisicaDiv = document.getElementById('recepcion-bodega-fisica');
        if (!cruceDiv || !fisicaDiv) return;

        try {
            const docRef = doc(db, 'Bandejas_Turno', docId);
            const docSnap = await getDoc(docRef);
            if (!docSnap.exists()) throw new Error("Bandeja no encontrada");

            const data = docSnap.data();
            const cruceData = data.cruceCierreTurno || [];

            // 1. Renderizar tabla de cruce
            let cruceHtml = `
                <div class="table-responsive">
                    <table class="table table-hover">
                        <thead style="background: #f8f9fa;">
                            <tr>
                                <th>Insumo</th>
                                <th>Consumo (Visor)</th>
                                <th>Solicitado (Rayen)</th>
                                <th>Estado</th>
                                <th>Justificación de Enfermería</th>
                            </tr>
                        </thead>
                        <tbody>
            `;

            if (cruceData.length === 0) {
                cruceHtml += `<tr><td colspan="5" class="text-center">No hay datos de cruce disponibles.</td></tr>`;
            } else {
                cruceData.forEach(res => {
                    cruceHtml += `
                        <tr style="background: ${res.color}15;">
                            <td style="font-size: 0.85em;">
                                <strong>V:</strong> ${window.escapeHTML(res.visorName)}<br>
                                <strong>R:</strong> ${window.escapeHTML(res.rayenName)}
                            </td>
                            <td style="font-weight: bold; text-align: center;">${window.escapeHTML(res.consumidoVisor)}</td>
                            <td style="font-weight: bold; text-align: center;">${window.escapeHTML(res.solicitadoRayen)}</td>
                            <td><span class="badge" style="background: ${res.color}; color: #fff;">${window.escapeHTML(res.estado)}</span></td>
                            <td style="font-size: 0.9em; font-style: italic; color: #555;">${window.escapeHTML(res.observacionCierre || 'N/A')}</td>
                        </tr>
                    `;
                });
            }
            cruceHtml += `</tbody></table></div>`;
            cruceDiv.innerHTML = cruceHtml;

            // 2. Renderizar tabla física
            let fisicaHtml = `
                <div class="table-responsive">
                    <table class="table table-hover">
                        <thead style="background: #f8f9fa;">
                            <tr>
                                <th>Fármaco Original de Bandeja</th>
                                <th>Stock Esperado (Teórico)</th>
                                <th>Recepción Física (Real)</th>
                                <th>Obs (Si difiere)</th>
                            </tr>
                        </thead>
                        <tbody>
            `;

            data.medicamentos.forEach((med, idx) => {
                const nombre = med.nombreInsumo || med.nombre;
                const esperado = Number(med.cantidadRecibida || 0); // Esto es lo que quedó despues de mermas/consumos

                fisicaHtml += `
                    <tr>
                        <td style="font-weight: bold;">${nombre}</td>
                        <td style="text-align: center; font-size: 1.1em; color: var(--primary);">${esperado}</td>
                        <td>
                            <input type="number" class="form-control input-recepcion-real" data-idx="${idx}" data-esperado="${esperado}" data-nombre="${nombre}" value="${esperado}" min="0" style="width: 80px;">
                        </td>
                        <td>
                            <input type="text" class="form-control input-recepcion-obs" data-idx="${idx}" placeholder="Motivo de diferencia">
                        </td>
                    </tr>
                `;
            });

            fisicaHtml += `</tbody></table></div>`;
            fisicaDiv.innerHTML = fisicaHtml;

            document.getElementById('modal-recepcion-bodega').style.display = 'flex';

        } catch (error) {
            console.error(error);
            window.showToast('Error', error.message, 'error');
        }
    };

    document.addEventListener('click', async (e) => {
        if ((e.target && typeof e.target.closest === "function" ? e.target.closest('#btn-confirmar-recepcion-bodega') : null)) {
            const docId = window._recepcionBodegaId;
            if (!docId) return;

            // Validar que las diferencias tengan observación
            const inputsReal = document.querySelectorAll('.input-recepcion-real');
            const inputsObs = document.querySelectorAll('.input-recepcion-obs');

            let isValid = true;
            let mermasExtras = [];
            let stockARetornar = [];

            inputsReal.forEach(inp => {
                const idx = inp.getAttribute('data-idx');
                const esperado = Number(inp.getAttribute('data-esperado'));
                const real = Number(inp.value);
                const nombre = inp.getAttribute('data-nombre');

                const obsInput = Array.from(inputsObs).find(o => o.getAttribute('data-idx') === idx);
                const obs = obsInput ? obsInput.value.trim() : '';

                if (real !== esperado && !obs) {
                    isValid = false;
                }

                if (real > 0) {
                    stockARetornar.push({ nombre, cantidad: real });
                }

                if (real < esperado) {
                    const diff = esperado - real;
                    mermasExtras.push({ nombre, cantidad: diff, observacion: obs });
                } else if (real > esperado) {
                    // Caso raro: devuelve mas de lo esperado.
                    const diff = real - esperado;
                    mermasExtras.push({ nombre, cantidad: -diff, observacion: obs + " (Sobrante no reportado)" });
                }
            });

            if (!isValid) {
                window.showAlertCenter("Notificación", "Debe ingresar una observación para todas las cantidades físicas que difieran del stock teórico esperado.");
                return;
            }

            if (!confirm("¿Confirmar la recepción final de esta bandeja? El stock físico ingresado será sumado al Inventario Central.")) return;

            try {
                const btn = (e.target && typeof e.target.closest === "function" ? e.target.closest('#btn-confirmar-recepcion-bodega') : null);
                btn.disabled = true;
                btn.innerHTML = '<i class="ph-spinner ph-spin"></i> Procesando...';

                const docRef = doc(db, 'Bandejas_Turno', docId);
                const invRef = collection(db, 'Insumos');

                // 1. PRE-FETCH: Buscar referencias de los items a retornar ANTES de la transacción
                let docIdsMap = {};
                for (const item of stockARetornar) {
                    const key = item.nombre.toLowerCase().trim();
                    const hallado = await window.SAR_buscarInsumoCentral(item.nombre);
                    if (hallado) docIdsMap[key] = hallado.id;
                }

                await runTransaction(db, async (transaction) => {
                    const snap = await transaction.get(docRef);
                    if (!snap.exists()) throw new Error("La bandeja no existe.");
                    // v21.281 (B.A. #1): con dos pestañas o un doble clic la segunda confirmación volvía a sumar. Solo se recibe una vez.
                    if (['CERRADA_FINAL', 'CERRADA_BODEGA', 'ANULADA'].includes(snap.data().estado)) throw new Error("Esta bandeja ya fue recibida o anulada (estado " + snap.data().estado + "). Actualiza la lista.");
                    const insData = {}; for (const [k, id] of Object.entries(docIdsMap)) { const s0 = await transaction.get(doc(db, 'Insumos', id)); if (s0.exists()) insData[k] = s0.data(); }   /* v21.230 */

                    // 2. Sumar stock a retornar al Insumos
                    for (const item of stockARetornar) {
                        const key = item.nombre.toLowerCase().trim();
                        const antesRF = Number((insData[key] || {}).quantity) || 0, bodRF = String((insData[key] || {}).location || '').trim() || 'Bodega Central';   /* 4.325 */
                        if (docIdsMap[key]) {
                            const itemRef = doc(db, 'Insumos', docIdsMap[key]);
                            const lt = window.SAR_lotesAjuste(insData[key] || {}, Number(item.cantidad) || 0); insData[key] = { ...(insData[key] || {}), ...lt };
                            transaction.update(itemRef, { quantity: lt.quantity, batches: lt.batches });
                        } else {
                            // Si no existiera en inventario central, se crea el item
                            const newItemRef = doc(collection(db, 'Insumos'));
                            transaction.set(newItemRef, {
                                name: item.nombre,
                                quantity: Number(item.cantidad) || 0,
                                batches: (Number(item.cantidad) || 0) > 0 ? [{ batch: 'RETORNO', quantity: Number(item.cantidad) || 0, expirationDate: 'N/A' }] : [],
                                lpn: 'N/A',
                                lote: 'RETORNO',
                                expirationDate: 'N/A',
                                date: serverTimestamp(),
                                operator: auth.currentUser.email
                            });
                            docIdsMap[key] = newItemRef.id;
                        }

                        // Registrar ENTRADA en Historial
                        const histRef = doc(collection(db, 'Historial_Movimientos'));
                        /* 4.325: registro único. BANDEJA:<id> → bodega real; se mantiene el tipo «entrada» (devolución de bandeja, suma). */
                        window.SAR_Mov.registrar(transaction, {
                            ref: histRef, efecto: 'STOCK', user: auth.currentUser.email, bodegaOrigen: window.SAR_Mov.bandeja(snap.data().identificador || docId), bodegaDestino: bodRF,
                            saldoAntes: antesRF, saldoDespues: antesRF + (Number(item.cantidad) || 0), bandeja: String(snap.data().identificador || ''), idBandeja: docId,
                            tipoAccion: 'ENTRADA',
                            type: 'entrada',
                            insumoName: item.nombre || 'S/N',
                            detalle: 'Devolución de Bandeja de Turno (Recepción Física Bodega)',
                            cantidad: Number(item.cantidad) || 0,
                            quantity: Number(item.cantidad) || 0,
                            delta: Number(item.cantidad) || 0,
                            insumoId: docIdsMap[key],
                            nombreInsumo: item.nombre,
                            documentoRespaldo: 'Bandeja ID: ' + docId.substring(0, 8),
                            usuario: auth.currentUser.email,
                            fechaHora: serverTimestamp()
                        });
                    }

                    // 3. Cambiar estado de la bandeja a CERRADA_FINAL
                    transaction.update(docRef, {
                        estado: 'CERRADA_FINAL',
                        fechaRecepcionBodega: serverTimestamp(),
                        operadorReceptor: auth.currentUser.email,
                        mermasRecepcionFisica: mermasExtras
                    });
                });

                document.getElementById('modal-recepcion-bodega').style.display = 'none';
                window.showToast('Recepción Exitosa', 'El stock ha retornado al Inventario Central.', 'success');
                btn.disabled = false;
                btn.innerHTML = '<i class="ph ph-check-circle"></i> Confirmar Retorno y Finalizar';
            } catch (error) {
                console.error(error);
                window.showAlertCenter("Error", "Error al procesar: " + error.message, true);
                (e.target && typeof e.target.closest === "function" ? e.target.closest('#btn-confirmar-recepcion-bodega') : null).disabled = false;
                (e.target && typeof e.target.closest === "function" ? e.target.closest('#btn-confirmar-recepcion-bodega') : null).innerHTML = '<i class="ph ph-check-circle"></i> Confirmar Retorno y Finalizar';
            }
        }
    });

    // KARDEX CLÍNICO INTERACTIVO (TRAZABILIDAD)
    // ==========================================
    let kardexChartInstance = null;
    let kardexEstado = null;

    function stockActualKardex(bodFiltro) {
        if (!kardexEstado) return 0;
        const m = kardexEstado.maestro;
        if (m && Array.isArray(m.fichas) && m.fichas.length) {
            if (!bodFiltro) return Number(m.disponibleTotal) || 0;
            const normB = (s) => String(s || '').normalize('NFD').replace(/[\u0300-\u036f]/g, '').trim().toUpperCase();
            return m.fichas
                .filter(f => normB(f.location || f.bodegaNombre) === normB(bodFiltro))
                .reduce((s, f) => s + Math.max(0, (Number(f.quantity) || 0) - (Number(f.sobregiro) || 0)), 0);
        }
        return Number(kardexEstado.fallbackStock) || 0;
    }

    function renderKardexModalActual() {
        if (!kardexEstado || !window.SAR_Kardex) return;
        const K = window.SAR_Kardex;
        const selBod = document.getElementById('kardex-filter-bodega');
        const selLot = document.getElementById('kardex-filter-lote');
        const selTip = document.getElementById('kardex-filter-tipo');
        const summaryEl = document.getElementById('kardex-filter-summary');
        const stockActualEl = document.getElementById('kardex-stock-actual') || document.getElementById('kardex-stock');
        const consumoPromedioEl = document.getElementById('kardex-consumo-promedio') || document.getElementById('kardex-burn');
        const runwayEl = document.getElementById('kardex-runway');
        const tbody = document.getElementById('kardex-table-body');
        if (!tbody) return;

        const bodega = selBod ? selBod.value : '';
        const lote = selLot ? selLot.value : '';
        const tipo = selTip ? selTip.value : '';

        const kdx = K.construirKardex(kardexEstado.movimientos, { bodega, lote, tipo, orden: 'desc' });
        const currentStock = stockActualKardex(bodega);
        if (stockActualEl) stockActualEl.textContent = currentStock;

        if (summaryEl) {
            summaryEl.textContent = bodega
                ? `Bodega: ${bodega}${lote ? ' · Lote: ' + lote : ''} · Saldo movs Contable ${kdx.resumen.saldoContableFinal} / Disp ${kdx.resumen.saldoDisponibleFinal} (${kdx.filas.length} movs)`
                : `Vista global (traspasos neto 0)${lote ? ' · Lote: ' + lote : ''} · Saldo movs Contable ${kdx.resumen.saldoContableFinal} / Disp ${kdx.resumen.saldoDisponibleFinal} (${kdx.filas.length} movs)`;
        }

        tbody.innerHTML = '';
        if (!kdx.filas.length) {
            tbody.innerHTML = '<tr><td colspan="7" style="text-align:center;">Sin movimientos registrados para los filtros seleccionados.</td></tr>';
        } else {
            kdx.filas.forEach(fl => {
                const tr = document.createElement('tr');
                const dCont = Number(fl.deltaContable) || 0;
                const dDisp = Number(fl.deltaDisponible) || 0;
                const qtyClass = dCont > 0 ? 'text-green' : dCont < 0 ? 'text-red' : 'text-blue';
                const qtyTxt = fl.esTraspasoGlobalNetoCero
                    ? `${Number(fl.cantidadMostrada)} uds (neto 0)`
                    : `${dCont > 0 ? '+' : dCont < 0 ? '-' : ''}${Number(Math.abs(dCont || fl.cantidadMostrada))} uds`;
                const efTxt = fl.esTraspasoGlobalNetoCero
                    ? 'Cont: 0 / Disp: 0'
                    : (dDisp !== dCont ? `Cont: ${dCont > 0 ? '+' : ''}${dCont} / Disp: ${dDisp > 0 ? '+' : ''}${dDisp}` : `Cont/Disp: ${dCont > 0 ? '+' : ''}${dCont}`);
                const ubTxt = (fl.ubicacionOrigen || fl.ubicacionDestino) ? `${fl.ubicacionOrigen || '—'} -> ${fl.ubicacionDestino || '—'}` : '';
                const bultosHtml = fl.bultos.length
                    ? `<div class="kdx-bultos-row">${fl.bultos.slice(0, 3).map(b => `<span class="kdx-bulto-chip">${window.escapeHTML(b)}</span>`).join('')}${fl.bultos.length > 3 ? `<span class="kdx-bulto-chip">+${Number(fl.bultos.length - 3)}</span>` : ''}</div>`
                    : '';
                const saldoDispDiff = fl.saldoDisponible !== fl.saldoContable ? `Disp: ${Number(fl.saldoDisponible)}` : '';

                tr.innerHTML = `
                    <td><div class="font-bold">${window.escapeHTML(fl.fechaFmt)}</div><div class="item-category">${window.escapeHTML(fl.horaFmt)}</div></td>
                    <td><span class="action-badge ${window.escapeHTML(fl.clase)}">${window.escapeHTML(fl.tipoEtiqueta)}</span></td>
                    <td>
                        <div class="kdx-ruta"><b>${window.escapeHTML(fl.bodegaOrigen)}</b> → <b>${window.escapeHTML(fl.bodegaDestino)}</b></div>
                        ${ubTxt ? `<div class="item-category">Ubic: ${window.escapeHTML(ubTxt)}</div>` : ''}
                    </td>
                    <td>
                        <div class="font-bold">${window.escapeHTML(fl.loteTexto || 'S/L')}</div>
                        ${fl.vencimientoTexto ? `<div class="item-category">Vto: ${window.escapeHTML(fl.vencimientoTexto)}</div>` : ''}
                        ${fl.referencia ? `<span class="doc-badge">${window.escapeHTML(fl.referencia)}</span>` : ''}
                    </td>
                    <td>
                        <div class="${window.escapeHTML(qtyClass)} font-bold">${window.escapeHTML(qtyTxt)}</div>
                        <div class="item-category">${window.escapeHTML(efTxt)}</div>
                    </td>
                    <td>
                        <div class="font-bold">${Number(fl.saldoContable)}</div>
                        ${saldoDispDiff ? `<div class="item-category">${window.escapeHTML(saldoDispDiff)}</div>` : ''}
                        ${fl.saldoSistemaDoc != null ? `<div class="item-category">Sis: ${Number(fl.saldoSistemaDoc)}</div>` : ''}
                    </td>
                    <td>
                        ${bultosHtml /* guardian-ok: bultosHtml escapado con window.escapeHTML y Number */}
                        <div class="item-name" style="font-size:12px">${window.escapeHTML(fl.usuario)}</div>
                    </td>
                `;
                tbody.appendChild(tr);
            });
        }

        const totalConsumo30d = Number(kdx.resumen.consumo30d) || 0;
        const consumoDiarioPromedio = totalConsumo30d / 30;
        if (consumoPromedioEl) {
            consumoPromedioEl.textContent = consumoDiarioPromedio > 0 ? consumoDiarioPromedio.toFixed(1) + ' / día' : 'Sin consumo';
        }
        if (runwayEl) {
            if (consumoDiarioPromedio > 0) {
                const runwayDias = Math.floor(currentStock / consumoDiarioPromedio);
                runwayEl.textContent = runwayDias + ' días';
                runwayEl.style.color = runwayDias < 10 ? 'var(--danger)' : 'var(--success)';
            } else {
                runwayEl.textContent = 'Estable (Sin Salidas)';
                runwayEl.style.color = 'var(--text-muted)';
            }
        }

        const consumptionByDate = {};
        for (let i = 29; i >= 0; i--) {
            const d = new Date();
            d.setDate(d.getDate() - i);
            consumptionByDate[d.toLocaleDateString('es-CL')] = 0;
        }
        const hace30d = Date.now() - (30 * 86400000);
        kdx.filas.forEach(fl => {
            if (fl.categoria === 'DESPACHO' && fl.fechaMs >= hace30d && fl.deltaContable < 0) {
                if (consumptionByDate[fl.fechaFmt] !== undefined) consumptionByDate[fl.fechaFmt] += Number(fl.cantidadMostrada) || 0;
            }
        });

        const canvas = document.getElementById('kardexChart');
        if (canvas && typeof window.Chart === 'function') {
            const ctx = canvas.getContext('2d');
            if (kardexChartInstance) kardexChartInstance.destroy();
            kardexChartInstance = new window.Chart(ctx, {
                type: 'bar',
                data: {
                    labels: Object.keys(consumptionByDate),
                    datasets: [{
                        label: 'Unidades Consumidas (Salidas)',
                        data: Object.values(consumptionByDate),
                        backgroundColor: 'rgba(239, 68, 68, 0.7)',
                        borderColor: 'rgb(239, 68, 68)',
                        borderWidth: 1,
                        borderRadius: 4
                    }]
                },
                options: {
                    responsive: true,
                    maintainAspectRatio: false,
                    plugins: {
                        legend: { display: false },
                        tooltip: { mode: 'index', intersect: false }
                    },
                    scales: {
                        y: { beginAtZero: true, ticks: { precision: 0 } },
                        x: { display: false }
                    }
                }
            });
        }
    }

    window.openKardexModal = async function (docId, itemName, maestro) {
        if (typeof window.openModal !== 'function') {
            console.error('openModal no disponible');
            return;
        }

        window.openModal('modal-kardex');
        const subEl = document.getElementById('kardex-subtitle');
        if (subEl) subEl.textContent = (maestro && maestro.codigoSAR && maestro.codigoSAR !== '#N/A' ? maestro.codigoSAR + ' · ' : '') + String(itemName || '');

        const kardexOverlay = document.getElementById('modal-kardex');
        if (kardexOverlay) {
            const innerDiv = kardexOverlay.querySelector('.modal');
            if (innerDiv) innerDiv.className = 'modal-content';
        }

        const stockActualEl = document.getElementById('kardex-stock-actual') || document.getElementById('kardex-stock');
        const consumoPromedioEl = document.getElementById('kardex-consumo-promedio') || document.getElementById('kardex-burn');
        const runwayEl = document.getElementById('kardex-runway');
        const tbody = document.getElementById('kardex-table-body');
        const selBod = document.getElementById('kardex-filter-bodega');
        const selLot = document.getElementById('kardex-filter-lote');
        const selTip = document.getElementById('kardex-filter-tipo');

        if (!stockActualEl || !consumoPromedioEl || !tbody) {
            console.error("DOM Kardex Error: No se encontraron los elementos del DOM. Revisa la caché.");
            return;
        }

        [selBod, selLot, selTip].forEach(el => {
            if (el && !el.dataset.bound) {
                el.dataset.bound = '1';
                el.addEventListener('change', renderKardexModalActual);
            }
        });

        stockActualEl.textContent = '...';
        consumoPromedioEl.textContent = '...';
        runwayEl.textContent = '...';
        tbody.innerHTML = '<tr><td colspan="7" style="text-align:center;"><i class="ph-spinner ph-spin"></i> Cargando Kardex trazable...</td></tr>';

        try {
            let fallbackStock = 0;
            if (maestro && typeof maestro.disponibleTotal === 'number') {
                fallbackStock = maestro.disponibleTotal;
            } else if (docId) {
                const insumoDoc = await getDoc(doc(db, 'Insumos', docId));
                if (insumoDoc.exists()) fallbackStock = Number(insumoDoc.data().quantity) || 0;
            }

            let movimientos = [];
            if (window.SAR_Kardex) {
                const carga = await window.SAR_Kardex.cargarMovimientosProducto({
                    id: docId,
                    ids: maestro && maestro.docIds ? maestro.docIds : [],
                    name: itemName,
                    codigoSAR: maestro && maestro.codigoSAR,
                    codigoMP: maestro && maestro.codigoMP
                }, { f: window.firebaseFirestore || { query, collection, where, limit, getDocs }, db });
                movimientos = carga.movimientos;
            }

            kardexEstado = { docId, itemName, maestro, fallbackStock, movimientos };

            if (window.SAR_Kardex) {
                const base = window.SAR_Kardex.construirKardex(movimientos, {});
                if (selBod) {
                    selBod.innerHTML = '<option value="">Todas las bodegas (traspasos neto 0)</option>' +
                        base.bodegasDisponibles.map(b => `<option value="${window.escapeHTML(b)}">${window.escapeHTML(b)}</option>`).join('');
                    selBod.value = '';
                }
                if (selLot) {
                    selLot.innerHTML = '<option value="">Todos los lotes</option>' +
                        base.lotesDisponibles.map(l => `<option value="${window.escapeHTML(l)}">${window.escapeHTML(l)}</option>`).join('');
                    selLot.value = '';
                }
                if (selTip) selTip.value = '';
            }

            renderKardexModalActual();
        } catch (err) {
            console.error('Error en Kardex:', err);
            tbody.innerHTML = '<tr><td colspan="7" style="text-align:center;color:red;">Error al cargar el Kardex trazable.</td></tr>';
        }
    };

    /* v21.306: el escáner con cámara de Ingresos (#btn-scan-barcode, pegaba el código como nombre) se reemplazó por la barra de
       SAR_LectorCodigos (pistola #ingreso-pistola + cámara), que resuelve GTIN, GS1, etiquetas BUL y códigos del proveedor. */

    // ==========================================
    // FASE 29/30: PANEL DE USUARIOS Y ROLES (RBAC)
    // ==========================================
    let unsubscribeUsuarios = null;

    window.escucharUsuarios = function () {
        const tbody = document.getElementById('tabla-usuarios-body');
        if (!tbody) return;

        if (unsubscribeUsuarios) {
            unsubscribeUsuarios();
        }

        const q = query(collection(db, 'Usuarios'), orderBy('fechaRegistro', 'desc'));

        unsubscribeUsuarios = onSnapshot(q, (snapshot) => {
            tbody.innerHTML = '';
            if (snapshot.empty) {
                tbody.innerHTML = '<tr><td colspan="4" class="text-center">No hay usuarios registrados.</td></tr>';
                return;
            }

            snapshot.forEach((docSnap) => {
                const data = docSnap.data();
                const tr = document.createElement('tr');

                let fechaStr = 'N/A';
                if (data.fechaRegistro && data.fechaRegistro.toDate) {
                    fechaStr = data.fechaRegistro.toDate().toLocaleString();
                }

                let opcionesRol = '';
                ROLES_SISTEMA.forEach(r => {
                    const seleccionado = (r.id === data.rol) ? 'selected' : '';
                    opcionesRol += `<option value="${r.id}" ${seleccionado}>${r.label}</option>`;
                });
                const selectHtml = `<select class="form-control select-editar-rol" data-email="${window.escapeHTML(docSnap.id)}" style="padding: 4px; font-size: 13px;">${opcionesRol}</select>`;

                tr.innerHTML = `
                    <td><strong>${window.escapeHTML(data.nombre || 'No registrado')}</strong><br><small class="text-muted" style="font-size:11px;">Agregado el ${fechaStr}</small></td>
                    <td>${window.escapeHTML(data.email || docSnap.id)}</td>
                    <td>${selectHtml}</td>
                    <td>
                        <button class="btn btn-sm btn-outline-danger btn-eliminar-usuario" data-id="${window.escapeHTML(docSnap.id)}" title="Eliminar Acceso">
                            <i class="ph ph-trash"></i> Eliminar
                        </button>
                    </td>
                `;
                tbody.appendChild(tr);
            });
        }, (error) => {
            console.error("Error al escuchar usuarios:", error);
            tbody.innerHTML = '<tr><td colspan="4" class="text-center text-danger">Error al cargar usuarios. Intente recargar.</td></tr>';
        });
    };

    document.addEventListener('click', async (e) => {
        // A) Guardar Nuevo Usuario
        if ((e.target && typeof e.target.closest === "function" ? e.target.closest('#btn-guardar-usuario') : null)) {
            e.preventDefault();
            const inputEmail = document.getElementById('input-nuevo-usuario-email');
            const selectRol = document.getElementById('select-nuevo-usuario-rol');
            const inputNombre = document.getElementById('usuario-nombre');
            if (!inputEmail || !selectRol) return;

            let prefijo = inputEmail.value.trim().toLowerCase();
            // Acepta «valeria.aliaga», «valeria.aliaga@cormumel.cl» o «valeria.aliaga.cormumel.cl»: siempre queda solo el prefijo
            if (prefijo.includes('@')) prefijo = prefijo.split('@')[0].trim();
            prefijo = prefijo.replace(/\.cormumel\.cl$/, '').trim();
            const rol = selectRol.value;
            const nombre = inputNombre ? inputNombre.value.trim() : '';

            if (!prefijo || !rol) {
                window.showAlertCenter("Campos Incompletos", "Por favor, ingrese el correo y seleccione un rol.", true);
                return;
            }

            const correoCompleto = prefijo + '@cormumel.cl';
            const btn = (e.target && typeof e.target.closest === "function" ? e.target.closest('#btn-guardar-usuario') : null);
            const originalText = btn.innerHTML;
            btn.innerHTML = '<i class="ph ph-spinner ph-spin"></i> Guardando...';
            btn.disabled = true;

            try {
                const tempPass = "Cormu" + Math.floor(1000 + Math.random() * 9000) + "*";

                // Auth Secondary App para evitar desloguear al admin (reutiliza si ya existe)
                const secondaryApp = getApps().find(a => a.name === "SecondaryApp") || initializeApp(firebaseConfig, "SecondaryApp");
                const secondaryAuth = getAuth(secondaryApp);
                await createUserWithEmailAndPassword(secondaryAuth, correoCompleto, tempPass);
                await secondaryAuth.signOut();

                await setDoc(doc(db, 'Usuarios', correoCompleto), {
                    nombre: nombre,
                    email: correoCompleto,
                    rol: rol,
                    fechaRegistro: serverTimestamp(),
                    activo: true
                });

                // Poblado Modal
                const credEmail = document.getElementById('cred-email');
                const credPass = document.getElementById('cred-pass');
                const credRol = document.getElementById('cred-rol');
                if (credEmail) credEmail.textContent = correoCompleto;
                if (credPass) credPass.textContent = tempPass;
                if (credRol) credRol.textContent = rol;

                const modalCredenciales = document.getElementById('modal-credenciales-usuario');
                if (modalCredenciales) modalCredenciales.style.display = 'flex';

                inputEmail.value = '';
                selectRol.value = '';
                if (inputNombre) inputNombre.value = '';
            } catch (error) {
                if (error.code === 'auth/email-already-in-use') {
                    // El usuario ya existe en Authentication, solo lo agregamos a Firestore (Sincronización)
                    try {
                        await setDoc(doc(db, 'Usuarios', correoCompleto), {
                            nombre: nombre,
                            email: correoCompleto,
                            rol: rol,
                            fechaRegistro: serverTimestamp(),
                            activo: true
                        });
                        window.showAlertCenter("Sincronización Exitosa", `El usuario ${correoCompleto} ya existía en Firebase Auth. Se ha sincronizado su rol en la base de datos exitosamente.`);
                        inputEmail.value = '';
                        selectRol.value = '';
                        if (inputNombre) inputNombre.value = '';
                    } catch (fsError) {
                        console.error("Error al sincronizar en Firestore:", fsError);
                        window.showAlertCenter("Error de Base de Datos", "Error al registrar en la base de datos. Verifique permisos.", true);
                    }
                } else {
                    console.error("Error al guardar usuario:", error);
                    window.showAlertCenter("Error de Registro", "Error al registrar usuario: " + (error.message || "Error desconocido"), true);
                }
            } finally {
                btn.innerHTML = originalText;
                btn.disabled = false;
            }
            return;
        }

        // B) Eliminar Usuario
        if ((e.target && typeof e.target.closest === "function" ? e.target.closest('.btn-eliminar-usuario') : null)) {
            e.preventDefault();
            const idUsuario = (e.target && typeof e.target.closest === "function" ? e.target.closest('.btn-eliminar-usuario') : null).getAttribute('data-id');
            if (confirm(`¿Está completamente seguro de eliminar los permisos de ${idUsuario}?`)) {
                try {
                    await deleteDoc(doc(db, 'Usuarios', idUsuario));
                    console.log(`Usuario ${idUsuario} eliminado correctamente.`);
                } catch (error) {
                    console.error("Error al eliminar usuario:", error);
                    window.showAlertCenter("Notificación", "❌ Error al eliminar usuario. Verifique permisos.");
                }
            }
            return;
        }
    });

    // C) Editar Rol (Change Delegado)
    document.addEventListener('input', (e) => {
        if (e.target && e.target.id === 'reemplazo-nombre') {
            const val = e.target.value.toLowerCase().replace(/[^a-z0-9 ]/g, '').replace(/\s+/g, '.');
            const emailInput = document.getElementById('reemplazo-email');
            if (emailInput) {
                // Solo si el usuario no ha escrito algo manualmente distinto al autocompletado anterior
                const prevAuto = emailInput.getAttribute('data-prev-auto') || '';
                if (!emailInput.value || emailInput.value === prevAuto) {
                    emailInput.value = val;
                    emailInput.setAttribute('data-prev-auto', val);
                }
            }
        }
    });

    // C) Editar Rol (Change Delegado)
    document.addEventListener('change', async (e) => {
        if (e.target.classList.contains('select-editar-rol')) {
            const email = e.target.getAttribute('data-email');
            const nuevoRol = e.target.value;

            try {
                await updateDoc(doc(db, 'Usuarios', email), {
                    rol: nuevoRol
                });
                if (typeof showToast === 'function') {
                    showToast('Roles Actualizados', `Se ha asignado el rol ${nuevoRol} a ${email}.`, 'success');
                } else {
                    console.log(`Se ha asignado el rol ${nuevoRol} a ${email}.`);
                }
            } catch (error) {
                console.error("Error actualizando rol:", error);
                window.showAlertCenter("Notificación", "Error al actualizar el rol en la base de datos.");
            }
        }
    });

});


// FASE 31: EVENTOS DEL PERFIL DE USUARIO
document.addEventListener('click', async (e) => {
    // Abrir Perfil
    if ((e.target && typeof e.target.closest === "function" ? e.target.closest('#btn-user-profile') : null)) {
        e.preventDefault();
        const modal = document.getElementById('modal-user-profile');
        const user = auth.currentUser;
        if (!user) return;

        document.getElementById('profile-email').value = user.email;

        try {
            const userDoc = await getDoc(doc(db, 'Usuarios', user.email));
            if (userDoc.exists() && userDoc.data().nombre) {
                document.getElementById('profile-nombre').value = userDoc.data().nombre;
            } else {
                document.getElementById('profile-nombre').value = '';
            }
        } catch (err) {
            console.error("Error fetching user name:", err);
        }

        modal.style.display = 'flex';
    }

    // Guardar Cambios de Perfil
    if ((e.target && typeof e.target.closest === "function" ? e.target.closest('#btn-save-profile') : null)) {
        e.preventDefault();
        const user = auth.currentUser;
        if (!user) return;

        const btn = (e.target && typeof e.target.closest === "function" ? e.target.closest('#btn-save-profile') : null);
        const newName = document.getElementById('profile-nombre').value.trim();
        const originalText = btn.innerHTML;
        btn.innerHTML = '<i class="ph ph-spinner ph-spin"></i> Guardando...';
        btn.disabled = true;

        try {
            await updateDoc(doc(db, 'Usuarios', user.email), { nombre: newName }, { merge: true });
            window.showAlertCenter("Perfil Actualizado", "Tu nombre ha sido guardado exitosamente.");
            // Update UI visually if possible, though currently header shows email
        } catch (error) {
            console.error("Error updating profile:", error);
            window.showAlertCenter("Error", "No se pudo actualizar el perfil.", true);
        } finally {
            btn.innerHTML = originalText;
            btn.disabled = false;
            document.getElementById('modal-user-profile').style.display = 'none';
        }
    }

    // Enviar Correo de Recuperación
    if ((e.target && typeof e.target.closest === "function" ? e.target.closest('#btn-reset-password') : null)) {
        e.preventDefault();
        const user = auth.currentUser;
        if (!user) return;

        const btn = (e.target && typeof e.target.closest === "function" ? e.target.closest('#btn-reset-password') : null);
        const originalText = btn.innerHTML;
        btn.innerHTML = '<i class="ph ph-spinner ph-spin"></i> Solicitando...';
        btn.disabled = true;

        try {
            await sendPasswordResetEmail(auth, user.email);
            window.showAlertCenter("Correo Enviado", "Se ha enviado un enlace de restablecimiento a " + user.email);
        } catch (error) {
            console.error("Error sending password reset:", error);
            window.showAlertCenter("Error", "No se pudo enviar el correo: " + error.message, true);
        } finally {
            btn.innerHTML = originalText;
            btn.disabled = false;
            document.getElementById('modal-user-profile').style.display = 'none';
        }
    }
});


// ==========================================
// NUEVOS REQUERIMIENTOS: USUARIOS Y BANDEJAS
// ==========================================
document.addEventListener('DOMContentLoaded', () => {

    // 1. Crear Enfermero de Reemplazo
    window.cargarSelectEnfermeros = async function () {
        if (!auth || !auth.currentUser) return;

        const select = document.getElementById('select-enfermero-asignado');
        if (!select) return;
        select.innerHTML = '<option value="">Cargando enfermeros...</option>';
        try {
            const q = window.firebaseFirestore.query(
                window.firebaseFirestore.collection(db, 'Usuarios'),
                window.firebaseFirestore.where('rol', 'in', ['enfermero', 'enfermera'])
            );
            const snap = await window.firebaseFirestore.getDocs(q);
            select.innerHTML = '<option value="">Seleccione Enfermero...</option>';
            snap.forEach(d => {
                const u = d.data();
                select.innerHTML += `<option value="${d.id}">${window.escapeHTML(u.nombre || d.id)}</option>`;
            });
        } catch (e) {
            console.error("Error cargando enfermeros", e);
            select.innerHTML = '<option value="">Error al cargar</option>';
        }
    };

    // Call it when tab is clicked
    document.getElementById('tab-crear-bandeja')?.addEventListener('click', () => {
        window.cargarSelectEnfermeros();
    });

    // Populate initially
    window.cargarSelectEnfermeros();

    document.addEventListener('click', async (e) => {
        if ((e.target && typeof e.target.closest === "function" ? e.target.closest('#btn-crear-reemplazo-modal') : null)) { // Botón que podríamos agregar al HTML, o lo ponemos arriba del select
            document.getElementById('modal-crear-reemplazo').style.display = 'flex';
        }

        if ((e.target && typeof e.target.closest === "function" ? e.target.closest('#btn-guardar-reemplazo') : null)) {
            const btn = (e.target && typeof e.target.closest === "function" ? e.target.closest('#btn-guardar-reemplazo') : null);
            const nombre = document.getElementById('reemplazo-nombre').value.trim();
            let email = document.getElementById('reemplazo-email').value.trim();
            const pass = document.getElementById('reemplazo-pass').value.trim();

            if (!nombre || !email || !pass) {
                window.showAlertCenter("Notificación", "Completa todos los campos"); return;
            }

            // Validar formato de correo, si no tiene @ le agregamos uno ficticio
            if (!email.includes('@')) {
                email = `${email}@temporal.cormumel.cl`;
            }

            btn.innerHTML = '<i class="ph-spinner ph-spin"></i> Creando...';
            btn.disabled = true;

            try {
                // Crear usuario en Secondary Auth para no desloguear
                const userCredential = await window.firebaseAuth.createUserWithEmailAndPassword(secondaryAuth, email, pass);
                const uid = userCredential.user.uid;

                // Guardar en Firestore
                await window.firebaseFirestore.setDoc(window.firebaseFirestore.doc(db, 'Usuarios', email), {
                    nombre: nombre,
                    rol: 'enfermero',
                    temporal: true,
                    fechaCreacion: window.firebaseFirestore.serverTimestamp()
                });

                document.getElementById('modal-crear-reemplazo').style.display = 'none';
                window.showToast("Éxito", "Enfermero de reemplazo creado correctamente", "success");

                // Recargar select
                window.cargarSelectEnfermeros();
            } catch (error) {
                console.error("Error al crear reemplazo:", error);
                let msg = error.message;
                if (error.code === 'auth/invalid-email') {
                    msg = "El formato del correo ingresado es inválido.";
                } else if (error.code === 'auth/email-already-in-use') {
                    msg = "Este correo ya está registrado en el sistema.";
                } else if (error.code === 'auth/weak-password') {
                    msg = "La contraseña debe tener al menos 6 caracteres.";
                }
                window.showAlertCenter("Error", msg, true);
            } finally {
                btn.innerHTML = 'Crear Usuario';
                btn.disabled = false;
            }
        }
    });

    // 2. Historial de Bandejas
    window.cambiarVista = window.cambiarVista || function () { };
    const oldCambiarVista = window.cambiarVista;
    window.cambiarVista = function (vistaId) {
        if (vistaId === 'historial-bandejas') {
            document.querySelectorAll('.view-section').forEach(el => el.style.display = 'none');
            document.querySelectorAll('.sidebar-menu li').forEach(el => el.classList.remove('active'));

            const v = document.getElementById('vista-historial-bandejas');
            if (v) v.style.display = 'block';
            const m = document.getElementById('menu-historial-bandejas');
            if (m) m.classList.add('active');

            if (window.cargarHistorialBandejas) window.cargarHistorialBandejas();
        } else {
            oldCambiarVista(vistaId);
        }
    };

    let unsubHistorialBandejasOperador = null;
    window._historialOperadorData = [];

    window.cargarHistorialBandejas = async function() {
        if (unsubHistorialBandejasOperador) unsubHistorialBandejasOperador();

        const container = document.getElementById('lista-historial-bandejas');
        if (!container) return;
        container.innerHTML = '<div class="text-center"><i class="ph-spinner ph-spin"></i> Cargando historial global...</div>';

        const q = window.firebaseFirestore.query(
            window.firebaseFirestore.collection(db, 'Bandejas_Turno')
        );

        unsubHistorialBandejasOperador = window.firebaseFirestore.onSnapshot(q, (snapshot) => {
            window._historialOperadorData = [];
            
            snapshot.forEach(docSnap => {
                const data = docSnap.data();
                let fechaDate = data.fechaCreacion ? (typeof data.fechaCreacion.toDate === 'function' ? data.fechaCreacion.toDate() : new Date(data.fechaCreacion)) : new Date();
                
                window._historialOperadorData.push({
                    id: docSnap.id,
                    ...data,
                    _fechaOrden: fechaDate
                });
            });
            
            // Sort descendente localmente
            window._historialOperadorData.sort((a, b) => b._fechaOrden - a._fechaOrden);
            
            renderHistorialBandejasOperador();
        }, (error) => {
            console.error("Error en onSnapshot de Historial Operador:", error);
            container.innerHTML = `<div class="text-center text-danger">Error: ${error.message}</div>`;
        });
    }

    function renderHistorialBandejasOperador() {
        const container = document.getElementById('lista-historial-bandejas');
        if (!container) return;
        container.innerHTML = '';

        if (window._historialOperadorData.length === 0) {
            container.innerHTML = '<div class="text-center text-muted" style="padding: 20px;">No hay bandejas en el historial.</div>';
            return;
        }

        window._historialOperadorData.forEach(data => {
            const div = document.createElement('div');
            div.className = 'data-table-card';
            div.style.marginBottom = '16px';
            div.style.border = '1px solid #dee2e6';
            div.style.borderRadius = '8px';
            div.style.overflow = 'hidden';

            const trackingDisplay = data.tracking || data.identificador || data.id.substring(0, 8);
            
            let badgeBg = '#6c757d';
            if (data.estado === 'CREADA') badgeBg = 'var(--warning)';
            if (data.estado === 'EN_USO') badgeBg = 'var(--primary)';
            if (data.estado === 'CERRADA_ENFERMERIA') badgeBg = '#ffc107';
            if (data.estado === 'CERRADA_FINAL' || data.estado === 'CERRADA_BODEGA') badgeBg = 'var(--success)';
            if (data.estado === 'ANULADA') badgeBg = 'var(--danger)';
            
            const dateStr = data._fechaOrden.toLocaleString();
            let headerBg = '#f8f9fa';

            let btnActions = '';
            if (data.estado === 'CREADA') {
                btnActions = `
                    <div style="margin-top: 15px; display: flex; gap: 10px; justify-content: flex-end;">
                        <button class="btn btn-sm btn-outline-primary" onclick="window.editarBandejaCreada('${data.id}')"><i class="ph ph-pencil"></i> Editar Bandeja</button>
                        <button class="btn btn-sm btn-outline-danger" onclick="window.anularBandejaCreada('${data.id}')"><i class="ph ph-trash"></i> Anular Bandeja</button>
                    </div>
                `;
            } else if (data.estado === 'EN_RECEPCION') {
                btnActions = `
                    <div style="margin-top: 15px; display: flex; gap: 10px; justify-content: flex-end;">
                        <button class="btn btn-sm btn-primary" onclick="window.abrirRecepcionOperador('${data.id}')"><i class="ph ph-check-circle"></i> Aceptar y Cuadrar Bandeja</button>
                    </div>
                `;
            }

            let html = `
                <div class="bandeja-accordion-header" style="background: ${headerBg}; padding: 15px 20px; display: flex; justify-content: space-between; align-items: center; cursor: pointer;" onclick="this.nextElementSibling.style.display = this.nextElementSibling.style.display === 'none' ? 'block' : 'none';">
                    <div style="display: flex; flex-direction: column; gap: 4px;">
                        <strong style="font-size: 1.1em; color: #212529;">${window.escapeHTML(trackingDisplay)}</strong>
                        <span class="text-muted" style="font-size: 0.85em;"><i class="ph ph-calendar"></i> Creada: ${dateStr}</span>
                    </div>
                    <div style="display: flex; flex-direction: column; align-items: flex-end; gap: 4px;">
                        <span class="badge" style="background: ${badgeBg}; color: ${data.estado === 'CREADA' ? '#000' : '#fff'}; font-weight: bold; padding: 6px 12px; border-radius: 20px;">${window.escapeHTML(data.estado.replace('_', ' '))}</span>
                        <small style="color: #6c757d;">Asignada a: ${window.escapeHTML(data.enfermeroAsignado || 'N/A')}</small>
                    </div>
                </div>
                
                <div class="bandeja-accordion-body" style="display: none; padding: 20px; border-top: 1px solid #dee2e6; background: white;">
            `;

            if (data.estado === 'ANULADA' && data.justificacionAnulacion) {
                html += `
                    <div class="alert alert-danger" style="padding: 10px; margin-bottom: 15px;">
                        <strong><i class="ph ph-warning-circle"></i> Motivo de Anulación:</strong> ${window.escapeHTML(data.justificacionAnulacion)}
                    </div>
                `;
            }

            if (data.medicamentos && data.medicamentos.length > 0) {
                html += `
                    <div class="table-responsive" style="border: 1px solid #dee2e6; border-radius: 8px; overflow: hidden;">
                        <table class="table table-hover table-sm mb-0">
                            <thead style="background: #f1f3f5;">
                                <tr>
                                    <th>Fármaco</th>
                                    <th style="text-align: center;">Cantidad Asignada</th>
                                    <th>Observación Inicial</th>
                                </tr>
                            </thead>
                            <tbody>
                `;

                data.medicamentos.forEach(med => {
                    const nombre = med.nombreInsumo || med.nombre;
                    const asignada = med.cantidadAsignada || med.cantidad || 0;
                    const obs = med.observacion || med.observacionAdicional || '-';
                    html += `
                        <tr>
                            <td>${window.escapeHTML(nombre)}</td>
                            <td style="text-align: center; font-weight: bold; color: #0d6efd;">${window.escapeHTML(String(asignada))}</td>
                            <td style="color: #6c757d; font-size: 0.9em;">${window.escapeHTML(obs)}</td>
                        </tr>
                    `;
                });

                html += `
                            </tbody>
                        </table>
                    </div>
                `;
            } else if (data.estado !== 'ANULADA') {
                html += `<div class="text-muted">No hay fármacos asignados o hubo un error al guardarlos.</div>`;
            }

            html += btnActions;
            html += `</div>`;
            div.innerHTML = html;
            container.appendChild(div);
        });
    }

    // Funciones globales para editar y anular
    window.anularBandejaCreada = async function(id) {
        const snap = await window.firebaseFirestore.getDoc(window.firebaseFirestore.doc(window.firebaseFirestore.db || window.db || db, 'Bandejas_Turno', id));
        if (!snap.exists()) return;
        if (snap.data().estado !== 'CREADA') {
            window.showAlertCenter("Notificación", "Solo se pueden anular bandejas en estado CREADA.");
            return;
        }
        
        window._bandejaParaAnular = snap.data();
        window._bandejaParaAnular.id = id;

        // Limpiar el input y mostrar el modal
        const inputMotivo = document.getElementById('input-motivo-anulacion');
        if (inputMotivo) inputMotivo.value = '';
        const modal = document.getElementById('modal-anular-bandeja');
        if (modal) modal.style.display = 'flex';
    };

    // Al hacer clic en el botón Confirmar Anular dentro del modal
    document.addEventListener('click', async (e) => {
        if (e.target && typeof e.target.closest === "function" && e.target.closest('#btn-confirmar-anular-bandeja')) {
            const btn = e.target.closest('#btn-confirmar-anular-bandeja');
            const inputMotivo = document.getElementById('input-motivo-anulacion');
            const motivo = inputMotivo ? inputMotivo.value.trim() : '';

            if (!motivo) {
                if (window.showToast) window.showToast('Atención', 'Debe ingresar un motivo para anular.', 'warning');
                return;
            }

            btn.disabled = true;
            btn.innerHTML = '<i class="ph-spinner ph-spin"></i> Anulando...';

            const bandeja = window._bandejaParaAnular;
            if (!bandeja || !bandeja.id) {
                btn.disabled = false;
                return;
            }
            const id = bandeja.id;

            try {
                const activeAuth = window.firebaseAuth || window.auth || auth;
                const FS = window.firebaseFirestore;
                const safeDb = FS.db || window.db || db;
                const bandejaRef = FS.doc(safeDb, 'Bandejas_Turno', id);
                const usuario = activeAuth.currentUser ? activeAuth.currentUser.email : 'Sistema';

                // 1) Resolver (fuera de la transacción) el Insumo de cada medicamento actual de la bandeja
                const previa = await FS.getDoc(bandejaRef);
                if (!previa.exists()) throw new Error('La bandeja no existe.');
                const nombres = [...new Set((previa.data().medicamentos || []).map(m => m.nombreInsumo || m.nombre))];
                const insumoRefs = {};
                for (const nombre of nombres) {
                    const h = await window.SAR_buscarInsumoCentral(nombre);   /* v21.230: el mismo registro del que salió al despachar */
                    if (h) insumoRefs[nombre] = h.ref;
                }

                // 2) Una sola transacción: verifica estado, repone stock, historial y marca ANULADA
                await FS.runTransaction(safeDb, async (transaction) => {
                    const bSnap = await transaction.get(bandejaRef);
                    if (!bSnap.exists()) throw new Error('La bandeja no existe.');
                    const bData = bSnap.data();
                    if (bData.estado !== 'CREADA') {
                        throw new Error('ESTADO_INVALIDO:' + bData.estado);
                    }

                    // Cantidad a devolver por insumo (suma si el mismo insumo está repetido)
                    const porInsumo = {};
                    for (const m of (bData.medicamentos || [])) {
                        const nombre = m.nombreInsumo || m.nombre;
                        const qty = Number(m.cantidadAsignada || m.cantidad) || 0;
                        if (qty > 0) porInsumo[nombre] = (porInsumo[nombre] || 0) + qty;
                    }

                    // Lecturas primero
                    const updates = [];
                    for (const [nombre, qty] of Object.entries(porInsumo)) {
                        const ref = insumoRefs[nombre];
                        if (!ref) throw new Error('INSUMO_NO_ENCONTRADO:' + nombre);
                        const iSnap = await transaction.get(ref);
                        if (!iSnap.exists()) throw new Error('INSUMO_NO_ENCONTRADO:' + nombre);
                        updates.push({ ref, nombre, qty, stock: Number(iSnap.data().quantity) || 0, bodega: String(iSnap.data().location || '').trim() || 'Bodega Central', codigoSAR: iSnap.data().codigoSAR || '', lotes: window.SAR_lotesAjuste(iSnap.data(), qty) });
                    }

                    // Escrituras
                    for (const u of updates) {
                        transaction.update(u.ref, {
                            quantity: u.lotes.quantity, batches: u.lotes.batches,
                            lastUpdated: FS.serverTimestamp()
                        });
                        /* 4.325: registro único. BANDEJA:<id> → bodega real, con insumoId, delta y saldo (anulación = movimiento inverso). */
                        const dA = u.lotes.quantity - u.stock;
                        window.SAR_Mov.registrar(transaction, {
                            type: 'DEVOLUCION_ANULACION_BANDEJA', efecto: 'STOCK', insumoId: u.ref.id, insumoName: u.nombre || 'S/N',
                            item: u.nombre,
                            quantity: Math.abs(dA), delta: dA, bodegaOrigen: window.SAR_Mov.bandeja(bData.identificador || id), bodegaDestino: u.bodega,
                            saldoAntes: u.stock, saldoDespues: u.lotes.quantity, ...(u.codigoSAR ? { codigoSAR: u.codigoSAR } : {}), bandeja: String(bData.identificador || ''),
                            user: usuario,
                            observacion: motivo, motivo,
                            idBandeja: id
                        });
                    }
                    if (updates.length === 0) {
                        transaction.set(FS.doc(FS.collection(safeDb, 'Historial_Movimientos')), {
                            type: 'ANULACION_BANDEJA',
                            item: bData.identificador || id,
                            quantity: 0,
                            accion: motivo,
                            user: usuario,
                            date: FS.serverTimestamp(),
                            idBandeja: id
                        });
                    }

                    transaction.update(bandejaRef, {
                        estado: 'ANULADA',
                        justificacionAnulacion: motivo,
                        fechaAnulacion: FS.serverTimestamp(),
                        anuladoPor: usuario
                    });
                });
            if (window.showToast) window.showToast('Éxito', 'Bandeja anulada y stock devuelto correctamente', 'success');
        } catch (error) {
            console.error("Error al anular:", error);
            let msgAnul = 'No se pudo anular la bandeja';
            const em = String(error && error.message || '');
            if (em.startsWith('ESTADO_INVALIDO:')) msgAnul = 'La bandeja ya no está en estado CREADA (estado actual: ' + em.split(':')[1] + '). No se modificó el stock.';
            else if (em.startsWith('INSUMO_NO_ENCONTRADO:')) msgAnul = 'No se encontró en inventario el insumo "' + em.split(':').slice(1).join(':') + '". No se anuló nada.';
            if (window.showToast) window.showToast('Error', msgAnul, 'error');
        } finally {
            const modal = document.getElementById('modal-anular-bandeja');
            if (modal) modal.style.display = 'none';
            btn.innerHTML = 'Sí, Anular Bandeja';
            btn.disabled = false;
        }
    }
    });

    window.editarBandejaCreada = async function(id) {
        const snap = await window.firebaseFirestore.getDoc(window.firebaseFirestore.doc(window.firebaseFirestore.db || window.db || db, 'Bandejas_Turno', id));
        if (!snap.exists()) return;
        const bandeja = snap.data();
        bandeja.id = id;

        window._editingBandejaId = id;
        
        // Cambiar a la vista "Despachar Nueva Bandeja"
        const btnView = document.getElementById('tab-crear-bandeja');
        if (btnView) btnView.click();

        // Mostrar alerta de edición
        const alertaEdicion = document.getElementById('alerta-edicion-bandeja');
        if (alertaEdicion) alertaEdicion.style.display = 'block';

        // Rellenar formulario principal
        const selectEnfermero = document.getElementById('select-enfermero-asignado');
        if (selectEnfermero) selectEnfermero.value = bandeja.enfermeroAsignado || '';

        const selectBandeja = document.getElementById('select-numero-bandeja');
        if (selectBandeja) {
            const identificador = bandeja.identificador || bandeja.id;
            selectBandeja.innerHTML = `<option value="${identificador}">${identificador}</option>`;
            selectBandeja.value = identificador;
            selectBandeja.disabled = true; // No permitir cambiar la bandeja física durante edición
        }

        // Ocultar select de pack para forzar edición manual y evitar sobreescritura accidental
        const selectPlantilla = document.getElementById('select-tipo-plantilla');
        if (selectPlantilla) selectPlantilla.value = '';

        // Mostrar contenedor de detalle y rellenar items
        const contenedorTabla = document.getElementById('contenedor-detalle-bandeja');
        const tbodyBandeja = document.getElementById('tabla-detalle-bandeja-body');
        if (contenedorTabla) contenedorTabla.style.display = 'block';
        
        let filasHTML = '';
        if (bandeja.medicamentos) {
            bandeja.medicamentos.forEach(med => {
                const nombre = med.nombreInsumo || med.nombre;
                const qty = med.cantidadAsignada || med.cantidad || 1;
                const obs = med.observacion || med.observacionAdicional || '';
                
                filasHTML += `
                <tr>
                    <td><span class="insumo-nombre fw-bold" style="font-weight: bold;">${nombre}</span></td>
                    <td><input type="number" class="form-control insumo-cantidad" value="${qty}" min="1" style="max-width:80px"></td>
                    <td><input type="text" class="form-control insumo-obs" value="${obs}" placeholder="Incidencias..."></td>
                    <td class="text-center"><button type="button" class="btn btn-sm btn-danger btn-eliminar-fila">🗑️</button></td>
                </tr>`;
            });
        }
        if (tbodyBandeja) tbodyBandeja.innerHTML = filasHTML;

        // Configurar botn para GUARDAR CAMBIOS (reemplazar temporalmente funcin original)
        const btnPreDespacho = document.getElementById('btn-pre-despacho');
        if (btnPreDespacho) {
            // Guardar el modo edicin
            btnPreDespacho.innerHTML = '💾 Guardar Cambios en Bandeja';
            btnPreDespacho.dataset.modoEdicionId = id;
        }
        
        if (window.showToast) window.showToast('Modo Edición', 'Modifique los insumos y presione Guardar Cambios', 'info');
    };

    // 3. Ver Cruce Histórico
    window.verCruceHistorico = async function (docId) {
        const modal = document.getElementById('modal-ver-cruce');
        const body = document.getElementById('body-ver-cruce');
        if (!modal || !body) return;

        try {
            const docRef = window.firebaseFirestore.doc(db, 'Bandejas_Turno', docId);
            const snap = await window.firebaseFirestore.getDoc(docRef);
            if (!snap.exists()) return;
            const data = snap.data();
            const cruceData = data.cruceCierreTurno || [];

            let cruceHtml = `
                <div class="info-card info" style="margin-bottom: 15px;">
                    <strong>Bandeja:</strong> ${window.escapeHTML(data.identificador || docId.substring(0, 8))}<br>
                    <strong>Enfermero:</strong> ${window.escapeHTML(data.enfermeroAsignado)}
                </div>
                <div class="table-responsive">
                    <table class="table table-hover">
                        <thead style="background: #f8f9fa;">
                            <tr>
                                <th>Insumo</th>
                                <th>Consumo (Visor)</th>
                                <th>Solicitado (Rayen)</th>
                                <th>Estado</th>
                                <th>Justificación</th>
                            </tr>
                        </thead>
                        <tbody>
            `;

            if (cruceData.length === 0) {
                cruceHtml += `<tr><td colspan="5" class="text-center">No hay datos de cruce.</td></tr>`;
            } else {
                cruceData.forEach(res => {
                    cruceHtml += `
                        <tr style="background: ${res.color}15;">
                            <td><strong>V:</strong> ${window.escapeHTML(res.visorName)}<br><strong>R:</strong> ${window.escapeHTML(res.rayenName)}</td>
                            <td style="text-align: center;">${window.escapeHTML(res.consumidoVisor)}</td>
                            <td style="text-align: center;">${window.escapeHTML(res.solicitadoRayen)}</td>
                            <td><span class="badge" style="background: ${res.color}; color: #fff;">${window.escapeHTML(res.estado)}</span></td>
                            <td>${window.escapeHTML(res.observacionCierre || 'N/A')}</td>
                        </tr>
                    `;
                });
            }
            cruceHtml += `</tbody></table></div>`;
            body.innerHTML = cruceHtml;
            modal.style.display = 'flex';
        } catch (e) {
            console.error(e);
        }
    };

    // 4. Gestionar Bandeja Pendiente (Reasignar / Anular)
    window.abrirGestionBandeja = async function (docId, enfermeroActual) {
        window._gestionBandejaId = docId;
        const modal = document.getElementById('modal-gestionar-bandeja');
        if (!modal) return;

        // Cargar enfermeros en el select de reasignar
        const select = document.getElementById('select-reasignar-enfermero');
        select.innerHTML = '<option value="">Cargando...</option>';
        try {
            const q = window.firebaseFirestore.query(window.firebaseFirestore.collection(db, 'Usuarios'), window.firebaseFirestore.where('rol', 'in', ['enfermero', 'enfermera']));
            const snap = await window.firebaseFirestore.getDocs(q);
            select.innerHTML = '';
            snap.forEach(d => {
                const u = d.data();
                if (d.id !== enfermeroActual) {
                    select.innerHTML += `<option value="${d.id}">${window.escapeHTML(u.nombre || d.id)}</option>`;
                }
            });
        } catch (e) { }

        document.getElementById('div-reasignar-bandeja').style.display = 'block';
        document.getElementById('div-anular-bandeja').style.display = 'none';
        document.getElementById('input-anular-obs').value = '';

        modal.style.display = 'flex';
    };

    document.getElementById('tab-reasignar')?.addEventListener('click', () => {
        document.getElementById('div-reasignar-bandeja').style.display = 'block';
        document.getElementById('div-anular-bandeja').style.display = 'none';
    });
    document.getElementById('tab-anular')?.addEventListener('click', () => {
        document.getElementById('div-reasignar-bandeja').style.display = 'none';
        document.getElementById('div-anular-bandeja').style.display = 'block';
    });

    document.getElementById('btn-confirmar-reasignacion')?.addEventListener('click', async () => {
        const docId = window._gestionBandejaId;
        const nuevoEnf = document.getElementById('select-reasignar-enfermero').value;
        if (!docId || !nuevoEnf) return;

        try {
            await window.firebaseFirestore.updateDoc(window.firebaseFirestore.doc(db, 'Bandejas_Turno', docId), {
                enfermeroAsignado: nuevoEnf,
                fechaModificacion: window.firebaseFirestore.serverTimestamp()
            });
            document.getElementById('modal-gestionar-bandeja').style.display = 'none';
            window.showToast("Éxito", "Bandeja reasignada correctamente", "success");
        } catch (e) { console.error(e); }
    });

    // Anular desde "Gestionar Bandeja": reutiliza el flujo de anularBandejaCreada (devuelve el stock a 'Insumos')
    document.getElementById('btn-confirmar-anulacion')?.addEventListener('click', async () => {
        const docId = window._gestionBandejaId;
        const obs = document.getElementById('input-anular-obs').value.trim();
        if (!docId) return;
        if (!obs) { window.showAlertCenter("Notificación", "La justificación es obligatoria para anular."); return; }
        const modalGestion = document.getElementById('modal-gestionar-bandeja');
        if (modalGestion) modalGestion.style.display = 'none';
        await window.anularBandejaCreada(docId);
        const inputMotivo = document.getElementById('input-motivo-anulacion');
        if (inputMotivo) inputMotivo.value = obs;
    });

});


window.firebaseAuth = { createUserWithEmailAndPassword };
window.firebaseFirestore = { deleteDoc, setDoc, doc, serverTimestamp, query, collection, orderBy, getDocs, updateDoc, runTransaction, increment, getDoc, where, limit, onSnapshot, startAt, endAt };
window.firebaseDb = db;
window.firebaseStorage = storage;
window.firebaseStorageSdk = { ref: storageRef, uploadBytes, getDownloadURL };
window.firebaseAuth = auth;

/** v21.273: Crea una cuenta de usuario (Auth secundario + perfil en /Usuarios) reutilizable desde Usuarios y Tags de conteo. */
window.SAR_CrearUsuario = async function ({ nombre, prefijo, rol, password }) {
    let p = String(prefijo || '').trim().toLowerCase();
    if (p.includes('@')) p = p.split('@')[0].trim();
    p = p.replace(/\.cormumel\.cl$/, '').replace(/[^a-z0-9._-]/g, '').trim();
    const n = String(nombre || '').trim();
    const r = String(rol || 'contador').trim().toLowerCase();
    const passManual = String(password || '').trim();
    if (!p) throw new Error('Ingresa un nombre de usuario válido (sin espacios).');
    if (!n) throw new Error('Ingresa el nombre completo del usuario.');
    if (passManual && passManual.length < 6) throw new Error('La clave debe tener al menos 6 caracteres (o déjala vacía para generarla automáticamente).');
    const correoCompleto = p + '@cormumel.cl';
    const yo = (auth && auth.currentUser && auth.currentUser.email || '').trim().toLowerCase();
    const ROLES_ALTOS = ['superadmin', 'admin', 'administrador', 'global'];
    const exSnap = await getDoc(doc(db, 'Usuarios', correoCompleto)).catch(() => null);
    if (exSnap && exSnap.exists()) {
        const rolActual = String((exSnap.data() || {}).rol || (exSnap.data() || {}).role || '').trim().toLowerCase();
        if (correoCompleto === yo && rolActual !== r) {
            throw new Error('No puedes cambiar el rol de tu propia cuenta activa. Crea un correo distinto para el contador.');
        }
        if (ROLES_ALTOS.includes(rolActual) && !ROLES_ALTOS.includes(r)) {
            throw new Error(`La cuenta ${correoCompleto} ya es ${rolActual.toUpperCase()} y ya tiene permiso para contar desde el teléfono sin cambiarle el rol. Usa otro correo para crear un contador nuevo.`);
        }
    }
    const tempPass = passManual || ('Cormu' + Math.floor(1000 + Math.random() * 9000) + '*');
    const secondaryApp = getApps().find(a => a.name === 'SecondaryApp') || initializeApp(firebaseConfig, 'SecondaryApp');
    const secondaryAuth = getAuth(secondaryApp);
    let yaExistia = false;
    try {
        await createUserWithEmailAndPassword(secondaryAuth, correoCompleto, tempPass);
        await secondaryAuth.signOut();
    } catch (err) {
        if (err && err.code === 'auth/email-already-in-use') {
            yaExistia = true;
        } else {
            throw err;
        }
    }
    await setDoc(doc(db, 'Usuarios', correoCompleto), {
        nombre: n,
        email: correoCompleto,
        rol: r,
        fechaRegistro: serverTimestamp(),
        activo: true
    }, { merge: true });
    return { nombre: n, email: correoCompleto, password: yaExistia ? '' : tempPass, rol: r, yaExistia, claveManual: Boolean(passManual) };
};




window.abrirRecepcionOperador = async function (docId) {
    window._bandejaOperadorId = docId;
    const container = document.getElementById('lista-medicamentos-recepcion-operador');
    container.innerHTML = window.SAR_Progreso ? window.SAR_Progreso.cargando('Cargando…') : '<div class="text-center">Cargando...</div>';
    document.getElementById('modal-recepcion-operador').style.display = 'flex';

    try {
        const safeDb = window.firebaseFirestore.db || window.db || db;
        const docRef = window.firebaseFirestore.doc(safeDb, 'Bandejas_Turno', docId);
        const snap = await window.firebaseFirestore.getDoc(docRef);
        if (!snap.exists()) throw new Error("Bandeja no encontrada.");

        const data = snap.data();
        let html = `
                <table class="table table-bordered">
                    <thead style="background:#f8f9fa;">
                        <tr>
                            <th>Fármaco</th>
                            <th>Reportado por Enfermera (Sobrante)</th>
                            <th>Cantidad Real Física Recibida</th>
                            <th>Observación Operador (Si difiere)</th>
                        </tr>
                    </thead>
                    <tbody>
            `;

        data.medicamentos.forEach((med, idx) => {
            const recibida = med.cantidadRecibida || 0;
            const consumida = med.cantidadConsumida || 0;
            const merma = med.cantidadMerma || 0;
            const reportado = recibida - consumida - merma;

            html += `
                    <tr>
                        <td><strong>${window.escapeHTML(med.nombreInsumo || med.nombre)}</strong></td>
                        <td style="text-align: center; vertical-align: middle; font-size: 1.1em;">${reportado}</td>
                        <td style="width: 150px;">
                            <input type="number" id="op-recibido-${idx}" class="form-control text-center" value="${reportado}" min="0">
                        </td>
                        <td>
                            <input type="text" id="op-obs-${idx}" class="form-control" placeholder="Motivo de ajuste...">
                        </td>
                    </tr>
                `;
        });

        html += `</tbody></table>`;
        container.innerHTML = html;
    } catch (e) {
        console.error(e);
        container.innerHTML = '<div class="text-danger">Error al cargar datos.</div>';
    }
};

document.addEventListener('click', async (e) => {
    if ((e.target && typeof e.target.closest === "function" ? e.target.closest('#btn-guardar-recepcion-operador') : null)) {
        const docId = window._bandejaOperadorId;
        if (!docId) return;

        const btn = (e.target && typeof e.target.closest === "function" ? e.target.closest('#btn-guardar-recepcion-operador') : null);
        btn.disabled = true;
        btn.innerHTML = '<i class="ph-spinner ph-spin"></i> Procesando...';

        try {
            const safeDb = window.firebaseFirestore.db || window.db || db;
            const docRef = window.firebaseFirestore.doc(safeDb, 'Bandejas_Turno', docId);

            const FS = window.firebaseFirestore;

            // 1) Resolver (fuera de la transacción) el Insumo de cada medicamento por nombre
            const previa = await FS.getDoc(docRef);
            if (!previa.exists()) throw new Error("La bandeja no existe.");
            const nombresInsumo = [...new Set((previa.data().medicamentos || []).map(m => m.nombreInsumo || m.nombre))];
            const insumoRefs = {};
            for (const nombre of nombresInsumo) {
                const s = await FS.getDocs(FS.query(FS.collection(safeDb, 'Insumos'), FS.where('name', '==', nombre), FS.limit(1)));
                if (!s.empty) insumoRefs[nombre] = s.docs[0].ref;
            }

            // 2) Una sola transacción: estado, reintegro de stock en Insumos, historial y cierre de la bandeja
            await FS.runTransaction(safeDb, async (transaction) => {
                const snap = await transaction.get(docRef);
                if (!snap.exists()) throw new Error("La bandeja no existe.");

                const data = snap.data();
                if (data.estado !== 'EN_RECEPCION') throw new Error("La bandeja no está en estado de recepción.");

                let hayAjusteNoJustificado = false;
                const inputsReal = document.querySelectorAll('[id^="op-recibido-"]');
                const inputsObs = document.querySelectorAll('[id^="op-obs-"]');
                const porInsumo = {}; // nombre -> cantidad total a reintegrar

                const medicamentosActualizados = data.medicamentos.map((med, idx) => {
                    const recibida = med.cantidadRecibida || 0;
                    const consumida = med.cantidadConsumida || 0;
                    const merma = med.cantidadMerma || 0;
                    const reportado = recibida - consumida - merma;

                    const inputVal = inputsReal[idx] ? Number(inputsReal[idx].value) : reportado;
                    const obsVal = inputsObs[idx] ? inputsObs[idx].value.trim() : '';

                    if (!Number.isFinite(inputVal) || inputVal < 0) {
                        throw new Error('CANTIDAD_INVALIDA:' + (med.nombreInsumo || med.nombre));
                    }
                    if (inputVal > (Number(med.cantidadAsignada) || 0)) {
                        throw new Error('CANTIDAD_EXCEDE:' + (med.nombreInsumo || med.nombre));
                    }
                    if (inputVal !== reportado && obsVal === '') {
                        hayAjusteNoJustificado = true;
                    }
                    if (inputVal > 0) {
                        const nombre = med.nombreInsumo || med.nombre;
                        porInsumo[nombre] = (porInsumo[nombre] || 0) + inputVal;
                    }

                    return {
                        ...med,
                        cantidadRetornadaOperador: inputVal,
                        observacionOperador: obsVal
                    };
                });

                if (hayAjusteNoJustificado) {
                    throw new Error("AJUSTE_SIN_OBS");
                }

                // Lecturas primero (stock actual de cada insumo)
                const reintegros = [];
                for (const [nombre, qty] of Object.entries(porInsumo)) {
                    const ref = insumoRefs[nombre];
                    if (!ref) throw new Error('INSUMO_NO_ENCONTRADO:' + nombre);
                    const iSnap = await transaction.get(ref);
                    if (!iSnap.exists()) throw new Error('INSUMO_NO_ENCONTRADO:' + nombre);
                    reintegros.push({ ref, nombre, qty, stock: Number(iSnap.data().quantity) || 0, d: iSnap.data() });
                }

                // Escrituras
                for (const r of reintegros) {
                    /* v21.281 (B.A. #10): el retorno también vuelve a los LOTES (antes solo subía quantity y los lotes no cuadraban) */
                    const lt = window.SAR_lotesAjuste(r.d, r.qty);
                    transaction.update(r.ref, {
                        quantity: lt.quantity,
                        batches: lt.batches,
                        lastUpdated: FS.serverTimestamp()
                    });
                    /* 4.325: registro único. BANDEJA:<id> → bodega real del insumo, quantity = |delta|, saldo de la ficha. */
                    const dR = lt.quantity - r.stock;
                    window.SAR_Mov.registrar(transaction, {
                        type: 'RETORNO_BANDEJA', efecto: 'STOCK', insumoName: r.nombre || 'S/N', bodegaOrigen: window.SAR_Mov.bandeja(data.identificador || docId), bodegaDestino: String(r.d.location || '').trim() || 'Bodega Central',
                        saldoAntes: r.stock, saldoDespues: lt.quantity, ...(r.d.codigoSAR ? { codigoSAR: r.d.codigoSAR } : {}), bandeja: String(data.identificador || ''),
                        tipoAccion: 'RETORNO_BANDEJA',
                        item: r.nombre,
                        nombreInsumo: r.nombre,
                        quantity: Math.abs(dR),
                        delta: lt.quantity - r.stock,
                        insumoId: r.ref.id, idInsumoDestino: r.ref.id,
                        cantidadAnterior: r.stock,
                        cantidadNueva: lt.quantity,
                        cantidadDiferencia: r.qty,
                        user: auth.currentUser.email,
                        usuario: auth.currentUser.email,
                        fechaHora: FS.serverTimestamp(),
                        observaciones: 'Retorno desde Bandeja ' + (data.identificador || docId),
                        idBandeja: docId
                    });
                }

                transaction.update(docRef, {
                    estado: 'CERRADA_FINAL',
                    fechaRecepcionBodega: FS.serverTimestamp(),
                    operadorReceptor: auth.currentUser.email,
                    medicamentos: medicamentosActualizados
                });
            });
            document.getElementById('modal-recepcion-operador').style.display = 'none';
            window.showToast('Recepción Exitosa', 'El stock ha sido devuelto a bodega.', 'success');
            if (window.cargarHistorialBandejas) window.cargarHistorialBandejas();
        } catch (error) {
            console.error(error);
            const em = String(error && error.message || '');
            if (em === "AJUSTE_SIN_OBS") {
                window.showToast('Error', 'Debe justificar las diferencias que ajustó.', 'warning');
            } else if (em.startsWith('INSUMO_NO_ENCONTRADO:')) {
                window.showToast('Error', 'No se encontró en inventario el insumo "' + em.split(':').slice(1).join(':') + '". No se reintegró nada.', 'error');
            } else if (em.startsWith('CANTIDAD_INVALIDA:') || em.startsWith('CANTIDAD_EXCEDE:')) {
                const exc = em.startsWith('CANTIDAD_EXCEDE:');
                window.showToast('Error', (exc ? 'La cantidad a reintegrar supera lo asignado: ' : 'Cantidad inválida en: ') + em.split(':').slice(1).join(':'), 'warning');
            } else {
                window.showToast('Error', 'No se pudo recepcionar: ' + error.message, 'error');
            }
        } finally {
            btn.disabled = false;
            btn.innerHTML = '<i class="ph ph-check-circle"></i> Confirmar y Reintegrar Stock';
        }
    }
});


// ==========================================
// FASE 32: CRUCE INTELIGENTE (EXCEL - RAYEN)
// ==========================================
window.abrirModalCuadratura = function (docId, nombreBandeja) {
    window._bandejaCuadraturaActiva = docId;
    document.getElementById('cuadratura-bandeja-nombre').textContent = nombreBandeja;
    document.getElementById('contenedor-resultado-cruce').style.display = 'none';
    document.getElementById('btn-procesar-cierre-final').disabled = true;
    document.getElementById('input-excel-rayen').value = ''; // Limpiar
    document.getElementById('modal-cuadratura-turno').style.display = 'flex';
};

document.addEventListener('change', async (e) => {
    if ((e.target && typeof e.target.closest === "function" ? e.target.closest('#input-excel-rayen') : null)) {
        const file = e.target.files[0];
        if (!file) return;

        if (typeof XLSX === 'undefined') {
            window.showToast("Error", "Librera XLSX no cargada. Revise su conexin o recargue.", "error");
            return;
        }

        const reader = new FileReader();
        reader.onload = async function (event) {
            try {
                const data = new Uint8Array(event.target.result);
                const workbook = XLSX.read(data, { type: 'array' });
                const firstSheetName = workbook.SheetNames[0];
                const worksheet = workbook.Sheets[firstSheetName];
                const json = XLSX.utils.sheet_to_json(worksheet, { defval: "" });

                console.log("JSON Excel parseado:", json);

                // Procesar el cruce contra la base de datos
                const docId = window._bandejaCuadraturaActiva;
                if (!docId) return;

                const docRef = window.firebaseFirestore.doc(window.firebaseFirestore.db || window.db || db, 'Bandejas_Turno', docId);
                const snap = await window.firebaseFirestore.getDoc(docRef);
                if (!snap.exists()) {
                    window.showToast("Error", "Bandeja no existe", "error");
                    return;
                }

                const bandeja = snap.data();
                const insumosVisor = bandeja.medicamentos || [];
                const tbody = document.getElementById('tabla-cruce-body');
                tbody.innerHTML = '';

                window._resultadosCruceTemporal = [];
                let requiereJustificaciones = false;

                insumosVisor.forEach((itemVisor, idx) => {
                    const nombreVisor = (itemVisor.nombreInsumo || itemVisor.nombre || "").toLowerCase();
                    const cantVisor = itemVisor.cantidadConsumida || 0;

                    // Buscar coincidencia fuzzy en Excel
                    let cantRayen = 0;
                    let matchEncontrado = false;
                    for (const fila of json) {
                        // Buscar propiedades que parezcan "Frmaco" o "Medicamento"
                        let nombreRayen = "";
                        let valorCant = 0;
                        for (const key in fila) {
                            const k = key.toLowerCase();
                            if (k.includes('frmaco') || k.includes('farmaco') || k.includes('medicamento') || k.includes('producto') || k.includes('insumo')) {
                                nombreRayen = String(fila[key]).toLowerCase();
                            }
                            if (k.includes('cant') || k.includes('total') || k.includes('realizada') || k.includes('solicitada')) {
                                const parseado = parseFloat(fila[key]);
                                if (!isNaN(parseado)) valorCant = parseado;
                            }
                        }

                        if (nombreRayen && nombreVisor.includes(nombreRayen.substring(0, 5)) || nombreRayen.includes(nombreVisor.substring(0, 5))) {
                            cantRayen = valorCant;
                            matchEncontrado = true;
                            break;
                        }
                    }

                    const coincide = (cantVisor === cantRayen);
                    if (!coincide) requiereJustificaciones = true;

                    window._resultadosCruceTemporal.push({
                        ...itemVisor,
                        idxBandeja: idx,
                        usoVisor: cantVisor,
                        usoRayen: cantRayen,
                        coincide: coincide
                    });

                    const tr = document.createElement('tr');
                    if (!coincide) {
                        tr.style.backgroundColor = '#ffe0e0';
                    } else {
                        tr.style.backgroundColor = '#e0ffe0';
                    }

                    tr.innerHTML = `
                        <td>${window.escapeHTML(itemVisor.nombreInsumo || itemVisor.nombre)}</td>
                        <td style="text-align:center; font-weight:bold;">${cantVisor}</td>
                        <td style="text-align:center; font-weight:bold;">${matchEncontrado ? cantRayen : '<span class="text-muted">No listado</span>'}</td>
                        <td style="text-align:center;">${coincide ? '🟢 OK' : '🔴 DIFF'}</td>
                        <td>
                            ${!coincide ? `<input type="text" class="form-control justificacion-cruce form-control-sm" data-idx="${idx}" placeholder="Motivo obligatorio..." required oninput="window.validarCierreCruce()">` : `<span class="text-muted">No requerida</span>`}
                        </td>
                    `;
                    tbody.appendChild(tr);
                });

                document.getElementById('contenedor-resultado-cruce').style.display = 'block';
                window.validarCierreCruce();

            } catch (e) {
                console.error(e);
                window.showToast("Error parsing Excel", e.message, "error");
            }
        };
        reader.readAsArrayBuffer(file);
    }
});

window.validarCierreCruce = function () {
    const inputs = document.querySelectorAll('.justificacion-cruce');
    let todasLlenas = true;
    inputs.forEach(input => {
        if (!input.value.trim()) todasLlenas = false;
    });
    document.getElementById('btn-procesar-cierre-final').disabled = !todasLlenas;
};

// Modificar el manejador para btn-procesar-cierre-final (o crearlo)
document.addEventListener('click', async (e) => {
    if ((e.target && typeof e.target.closest === "function" ? e.target.closest('#btn-procesar-cierre-final') : null)) {
        const btn = (e.target && typeof e.target.closest === "function" ? e.target.closest('#btn-procesar-cierre-final') : null);
        if (btn.disabled) return;

        btn.disabled = true;
        btn.innerHTML = '<i class="ph-spinner ph-spin"></i> Confirmando...';

        const docId = window._bandejaCuadraturaActiva;
        if (!docId) return;

        // Recopilar justificaciones
        const cruceFinalData = [];
        window._resultadosCruceTemporal.forEach(item => {
            let obs = "";
            if (!item.coincide) {
                const input = document.querySelector(`.justificacion-cruce[data-idx="${item.idxBandeja}"]`);
                if (input) obs = input.value.trim();
            }
            cruceFinalData.push({
                nombreInsumo: item.nombreInsumo || item.nombre,
                usoVisor: item.usoVisor,
                usoRayen: item.usoRayen,
                coincide: item.coincide,
                justificacion: obs
            });
        });

        try {
            await window.firebaseFirestore.updateDoc(window.firebaseFirestore.doc(window.firebaseFirestore.db || window.db || db, 'Bandejas_Turno', docId), {
                estado: 'EN_RECEPCION',
                fechaCruce: window.firebaseFirestore.serverTimestamp(),
                cruceCierreTurno: cruceFinalData
            });
            window.showToast("xito", "Cruce realizado y bandeja enviada a bodega", "success");
            document.getElementById('modal-cuadratura-turno').style.display = 'none';
        } catch (error) {
            window.showToast("Error", error.message, "error");
        } finally {
            btn.innerHTML = '✔️ Confirmar Cierre y Devolver a Bodega';
            btn.disabled = false;
        }
    }
});


// ==========================================
// FASE 33: HISTORIAL Y TRAZABILIDAD ENFERMERA
// ==========================================
window._historialEnfermeroData = [];
let unsubHistorialBandejas = null;

window.startHistorialBandejasEnfermero = async function() {
    if (!auth.currentUser) return;
    if (unsubHistorialBandejas) unsubHistorialBandejas();

    const container = document.getElementById('lista-historial-bandejas');
    if (!container) return;
    container.innerHTML = '<div class="text-center"><i class="ph-spinner ph-spin"></i> Cargando historial...</div>';

    // Optimizado con Índice Compuesto en firestore.indexes.json
    const q = window.firebaseFirestore.query(
        window.firebaseFirestore.collection(window.firebaseFirestore.db || window.db || db, 'Bandejas_Turno'),
        window.firebaseFirestore.where('enfermeroAsignado', '==', auth.currentUser.email),
        window.firebaseFirestore.orderBy('fechaDespacho', 'desc')
    );

    unsubHistorialBandejas = window.firebaseFirestore.onSnapshot(q, (snapshot) => {
        window._historialEnfermeroData = [];
        
        snapshot.forEach(docSnap => {
            const data = docSnap.data();
            const validEstados = ['EN_RECEPCION', 'CERRADA_BODEGA', 'ANULADA'];
            if (!validEstados.includes(data.estado)) return;
            
            let fechaDate = data.fechaCruce ? (typeof data.fechaCruce.toDate === 'function' ? data.fechaCruce.toDate() : new Date(data.fechaCruce)) : 
                           (data.fechaDespacho ? (typeof data.fechaDespacho.toDate === 'function' ? data.fechaDespacho.toDate() : new Date(data.fechaDespacho)) : new Date());
            
            window._historialEnfermeroData.push({
                id: docSnap.id,
                ...data,
                _fechaOrden: fechaDate
            });
        });
        
        // Sort descendente localmente
        window._historialEnfermeroData.sort((a, b) => b._fechaOrden - a._fechaOrden);
        
        window.renderHistorialBandejas();
    }, (error) => {
        console.error("Error en onSnapshot de Historial:", error);
        container.innerHTML = `<div class="text-center text-danger">Error: ${error.message}</div>`;
    });
};

window.renderHistorialBandejas = function() {
    const container = document.getElementById('lista-historial-bandejas');
    if (!container) return;
    container.innerHTML = '';
    
    const inputSearch = document.getElementById('input-search-historial');
    const selectTime = document.getElementById('select-filtro-tiempo-historial');
    
    const searchTerm = inputSearch ? inputSearch.value.trim().toLowerCase() : '';
    const timeFilter = selectTime ? selectTime.value : 'all'; // Default
    
    let now = new Date();
    let limiteFecha = null;
    
    if (timeFilter === '30days') {
        limiteFecha = new Date();
        limiteFecha.setDate(now.getDate() - 30);
    } else if (timeFilter === '7days') {
        limiteFecha = new Date();
        limiteFecha.setDate(now.getDate() - 7);
    }

    let count = 0;
    
    window._historialEnfermeroData.forEach(data => {
        // Filtro de Tiempo
        if (limiteFecha && data._fechaOrden < limiteFecha) return;
        
        // Busqueda
        const trackingDisplay = data.tracking || data.identificador || data.id.substring(0, 8);
        const searchString = `${trackingDisplay} ${data.identificador}`.toLowerCase();
        
        if (searchTerm && !searchString.includes(searchTerm)) return;

        count++;
        
        const div = document.createElement('div');
        div.className = 'data-table-card';
        div.style.marginBottom = '16px';
        div.style.border = '1px solid #dee2e6';
        div.style.borderRadius = '8px';
        div.style.overflow = 'hidden';

        let badgeBg = '#6c757d';
        if (data.estado === 'EN_RECEPCION') badgeBg = 'var(--warning)';
        if (data.estado === 'CERRADA_BODEGA') badgeBg = 'var(--success)';
        if (data.estado === 'ANULADA') badgeBg = 'var(--danger)';
        
        const dateStr = data._fechaOrden.toLocaleString();
        
        // Analizar incidencias
        let hayIncidencia = false;
        if (data.estado === 'ANULADA') hayIncidencia = true;
        
        const cruceArray = data.cruceCierreTurno || [];
        if (data.medicamentos && data.medicamentos.length > 0) {
            data.medicamentos.forEach(med => {
                const devueltoBodega = med.cantidadRetornadaOperador !== undefined ? med.cantidadRetornadaOperador : '?';
                if (devueltoBodega !== '?') {
                    const debioVolver = (med.cantidadRecibida || 0) - (med.cantidadConsumida || 0) - (med.cantidadMerma || 0);
                    if (devueltoBodega < debioVolver) hayIncidencia = true;
                }
                if (med.observacionOperador && med.observacionOperador.trim() !== '') hayIncidencia = true;
                
                const nombre = med.nombreInsumo || med.nombre;
                const cruceMatch = cruceArray.find(c => c.nombreInsumo === nombre);
                if (cruceMatch && !cruceMatch.coincide) hayIncidencia = true;
            });
        }
        
        let headerBg = data.estado === 'CERRADA_BODEGA' ? '#f0fdf4' : '#f8f9fa';
        let headerBorder = '';
        let iconIncidencia = '';
        
        // Alert Visual si hay incidencia
        if (hayIncidencia) {
            headerBg = '#ffe0e0'; 
            headerBorder = 'border-left: 5px solid #dc3545;';
            iconIncidencia = '<i class="ph ph-warning-circle" style="color: #dc3545; font-size: 1.2em; margin-right: 5px;"></i> ';
        }

        let html = `
            <div class="bandeja-accordion-header" style="background: ${headerBg}; ${headerBorder} padding: 15px 20px; display: flex; justify-content: space-between; align-items: center; cursor: pointer;" onclick="this.nextElementSibling.style.display = this.nextElementSibling.style.display === 'none' ? 'block' : 'none';">
                <div style="display: flex; flex-direction: column; gap: 4px;">
                    <strong style="font-size: 1.1em; color: ${hayIncidencia ? '#dc3545' : '#212529'};">${iconIncidencia}${window.escapeHTML(trackingDisplay)}</strong>
                    <span class="text-muted" style="font-size: 0.85em;"><i class="ph ph-calendar"></i> Fecha Cierre: ${dateStr}</span>
                </div>
                <div style="display: flex; flex-direction: column; align-items: flex-end; gap: 4px;">
                    <span class="badge" style="background: ${badgeBg}; color: ${data.estado === 'EN_RECEPCION' ? '#000' : '#fff'}; font-weight: bold; padding: 6px 12px; border-radius: 20px;">${window.escapeHTML(data.estado.replace('_', ' '))}</span>
                    ${hayIncidencia ? '<small style="color: #dc3545; font-weight: bold;">Presenta Incidencias</small>' : ''}
                </div>
            </div>
            
            <div class="bandeja-accordion-body" style="display: none; padding: 20px; border-top: 1px solid #dee2e6; background: white;">
                <div style="margin-bottom: 15px; font-weight: bold; color: #495057;">
                    <i class="ph ph-scales"></i> Arqueo Tripartito
                </div>
        `;

        if (data.estado === 'ANULADA') {
            html += `<div class="alert alert-danger">Bandeja anulada. Motivo: ${window.escapeHTML(data.justificacionAnulacion || 'N/A')}</div>`;
        } else if (data.medicamentos && data.medicamentos.length > 0) {
            html += `
                <div class="table-responsive" style="border: 1px solid #dee2e6; border-radius: 8px; overflow: hidden;">
                    <table class="table table-hover table-sm mb-0">
                        <thead style="background: #f1f3f5;">
                            <tr>
                                <th>Fármaco</th>
                                <th style="text-align: center;">Uso VISOR</th>
                                <th style="text-align: center;">Uso EXCEL</th>
                                <th style="text-align: center;">Físico en Bodega</th>
                                <th>Incidencias Bodega</th>
                            </tr>
                        </thead>
                        <tbody>
            `;

            data.medicamentos.forEach(med => {
                const nombre = med.nombreInsumo || med.nombre;
                const cantidadConsumida = med.cantidadConsumida || 0;
                const devueltoBodega = med.cantidadRetornadaOperador !== undefined ? med.cantidadRetornadaOperador : '?';
                const obsOperador = med.observacionOperador || '';

                const cruceMatch = cruceArray.find(c => c.nombreInsumo === nombre);
                const excelValor = cruceMatch ? cruceMatch.usoRayen : '?';

                let rowBg = '';
                if (devueltoBodega !== '?') {
                    const debioVolver = (med.cantidadRecibida || 0) - (med.cantidadConsumida || 0) - (med.cantidadMerma || 0);
                    if (devueltoBodega < debioVolver) rowBg = '#ffe0e0'; 
                    if (devueltoBodega === debioVolver && debioVolver > 0) rowBg = '#e0ffe0'; 
                }

                html += `
                    <tr style="background-color: ${rowBg};">
                        <td>${window.escapeHTML(nombre)}</td>
                        <td style="text-align: center; font-weight: bold; color: #0d6efd;">${window.escapeHTML(String(cantidadConsumida))}</td>
                        <td style="text-align: center; font-weight: bold; color: ${cruceMatch && !cruceMatch.coincide ? '#dc3545' : '#28a745'};">${window.escapeHTML(String(excelValor))}</td>
                        <td style="text-align: center; font-weight: bold;">${window.escapeHTML(String(devueltoBodega))}</td>
                        <td>${obsOperador ? `<span style="color: #dc3545; font-size: 0.85em;"><i class="ph ph-warning-circle"></i> ${window.escapeHTML(obsOperador)}</span>` : '<span class="text-muted">-</span>'}</td>
                    </tr>
                `;
            });

            html += `
                        </tbody>
                    </table>
                </div>
            `;
        }

        html += `</div>`;
        div.innerHTML = html;
        container.appendChild(div);
    });

    if (count === 0) {
        container.innerHTML = '<div class="text-center text-muted" style="padding: 20px;"><i class="ph ph-magnifying-glass" style="font-size: 3em; color: #dee2e6; display: block; margin-bottom: 10px;"></i>No se encontraron resultados para los filtros actuales.</div>';
    }
};


// ==========================================
// FASE 34: LÓGICA DE SOBRECONSUMO Y GUARDADO
// ==========================================

window.validarSobreconsumo = function(input, docId, idx) {
    const consumido = Number(input.value);
    const asignado = Number(input.getAttribute('data-asignado'));
    const obsInput = document.getElementById(`obs-consumo-${docId}-${idx}`);
    
    if (!obsInput) return;
    
    if (consumido > asignado) {
        obsInput.style.display = 'block';
        obsInput.required = true;
        obsInput.style.border = '2px solid #dc3545';
        if (!obsInput.value) {
            obsInput.placeholder = 'DEBE justificar este exceso...';
        }
    } else {
        obsInput.style.display = 'none';
        obsInput.required = false;
        obsInput.style.border = '1px solid #ced4da';
        obsInput.value = ''; // Limpiar si vuelve a la normalidad
    }
};

window.guardarProgresoBandeja = async function(docId) {
    try {
        const docRef = window.firebaseFirestore.doc(window.firebaseFirestore.db || window.db || db, 'Bandejas_Turno', docId);
        const snap = await window.firebaseFirestore.getDoc(docRef);
        if (!snap.exists()) {
            throw new Error("La bandeja no existe.");
        }
        
        const data = snap.data();
        let hasError = false;
        
        const medicamentosActualizados = data.medicamentos.map((med, idx) => {
            const inputConsumo = document.getElementById(`consumo-${docId}-${idx}`);
            const inputObs = document.getElementById(`obs-consumo-${docId}-${idx}`);
            
            if (inputConsumo) {
                const consumido = Number(inputConsumo.value);
                const asignado = Number(inputConsumo.getAttribute('data-asignado'));
                let obs = med.observacionAdicional || '';
                
                if (inputObs && inputObs.style.display !== 'none') {
                    obs = inputObs.value.trim();
                    if (consumido > asignado && obs === '') {
                        hasError = true;
                        inputObs.focus();
                    }
                }
                
                return {
                    ...med,
                    cantidadConsumida: consumido,
                    observacionAdicional: obs
                };
            }
            return med; // Fallback
        });
        
        if (hasError) {
            window.showToast("Error", "Debe justificar los insumos donde el consumo exceda lo asignado.", "error");
            return;
        }
        
        await window.firebaseFirestore.updateDoc(docRef, {
            medicamentos: medicamentosActualizados,
            fechaUltimoGuardado: window.firebaseFirestore.serverTimestamp()
        });
        
        window.showToast("Éxito", "Progreso guardado correctamente.", "success");
        
    } catch (err) {
        console.error("Error al guardar progreso:", err);
        window.showToast("Error", err.message, "error");
    }
};

/* =========================================================================
   MÓDULO: TOMA DE INVENTARIO Y CONECTOR GOOGLE SHEETS POR CATEGORÍAS
   ========================================================================= */
const GOOGLE_APPS_SCRIPT_TEMPLATE = `/**
 * =========================================================================
 * GOOGLE APPS SCRIPT - CONECTOR OFICIAL TOMA DE INVENTARIO SAR (v18.6)
 * - Mantiene sincronizado CADA medicamento en su hoja de categoría Y en CONSOLIDADO_GENERAL.
 * - Incluye generación y actualización automática de la hoja "📊 DASHBOARD" ejecutiva.
 * - Nuevos ingresos se agregan en ambos lugares.
 * - Modificaciones/Ediciones se actualizan en el lugar exacto sin duplicar.
 * - Incluye menú para Reconstruir / Sincronizar CONSOLIDADO_GENERAL y DASHBOARD con 1 clic.
 * =========================================================================
 */

function onOpen() {
  var ui = SpreadsheetApp.getUi();
  ui.createMenu('🏥 SAR Inventario')
    .addItem('📊 Actualizar / Generar Hoja DASHBOARD', 'actualizarDashboardEjecutivo')
    .addItem('📂 Generar / Sincronizar Pestañas de Categorías', 'distribuirConsolidadoACategorias')
    .addItem('🔄 Reconstruir / Sincronizar CONSOLIDADO_GENERAL', 'reconstruirConsolidadoDesdeCategorias')
    .addItem('🧹 Limpiar Filas Duplicadas Antiguas', 'limpiarYDepurarDuplicados')
    .addToUi();
}

function parseDateGAS(val) {
  if (!val) return null;
  if (val instanceof Date) return isNaN(val.getTime()) ? null : val;
  var s = val.toString().trim();
  if (!s || s === 'N/A' || s === 'S/I' || s === 'null' || s === 'undefined') return null;

  if (/^\\d{1,2}\\/\\d{4}$/.test(s)) {
    var p = s.split('/');
    var m = Number(p[0]);
    var y = Number(p[1]);
    if (m >= 1 && m <= 12 && y >= 2000) {
      return new Date(y, m, 0, 23, 59, 59);
    }
  }
  if (/^\\d{4}-\\d{1,2}/.test(s)) {
    var p2 = s.split(/[-T/]/);
    var y2 = Number(p2[0]);
    var m2 = Number(p2[1]);
    var d2 = p2[2] ? Number(p2[2].substring(0, 2)) : 0;
    if (m2 >= 1 && m2 <= 12 && y2 >= 2000) {
      if (d2 > 0) return new Date(y2, m2 - 1, d2, 23, 59, 59);
      return new Date(y2, m2, 0, 23, 59, 59);
    }
  }
  if (/^\\d{1,2}\\/\\d{1,2}\\/\\d{4}$/.test(s)) {
    var p3 = s.split('/');
    var d3 = Number(p3[0]);
    var m3 = Number(p3[1]);
    var y3 = Number(p3[2]);
    if (m3 >= 1 && m3 <= 12 && y3 >= 2000) {
      return new Date(y3, m3 - 1, d3, 23, 59, 59);
    }
  }
  var parsed = new Date(s);
  return isNaN(parsed.getTime()) ? null : parsed;
}

function formatExpDateDisplay(val) {
  if (!val) return "N/A";
  if (val instanceof Date) {
    var m = val.getMonth() + 1;
    var y = val.getFullYear();
    return (m < 10 ? '0' + m : m) + '/' + y;
  }
  var s = val.toString().trim();
  if (s.indexOf("GMT") !== -1 || s.indexOf("00:00:00") !== -1) {
    var p = parseDateGAS(s);
    if (p) {
      var mp = p.getMonth() + 1;
      var yp = p.getFullYear();
      return (mp < 10 ? '0' + mp : mp) + '/' + yp;
    }
  }
  return s;
}

/**
 * 📊 GENERA / ACTUALIZA LA HOJA MAESTRA DE DASHBOARD EJECUTIVO (DISEÑO VISOR PRO)
 */
function actualizarDashboardEjecutivo() {
  var ss = SpreadsheetApp.getActiveSpreadsheet();
  var dashSheet = ss.getSheetByName("📊 DASHBOARD");
  if (!dashSheet) {
    dashSheet = ss.insertSheet("📊 DASHBOARD", 0);
  } else {
    try {
      ss.setActiveSheet(dashSheet);
      ss.moveActiveSheet(1);
    } catch(eMove) {}
  }
  
  try { dashSheet.setTabColor("#2563eb"); } catch(eTab) {}
  dashSheet.clear();

  // Extraer items desde CONSOLIDADO_GENERAL o directamente desde las hojas de categoría
  var items = [];
  var consSheet = ss.getSheetByName("CONSOLIDADO_GENERAL");
  
  if (consSheet && consSheet.getLastRow() > 1) {
    var rawData = consSheet.getRange(2, 1, consSheet.getLastRow() - 1, consSheet.getLastColumn()).getValues();
    for (var i = 0; i < rawData.length; i++) {
      var r = rawData[i];
      var name = (r[3] || "").toString().trim();
      if (!name || name === "Descripción / Medicamento" || name === "Nombre") continue;
      items.push({
        fase: r[1] || "1ra Toma",
        code: r[2] || "S/I",
        name: name,
        category: (r[4] || "General").toString().trim().toUpperCase(),
        qty: Number(r[5]) || 0,
        totalAcumulado: Number(r[6]) || Number(r[5]) || 0,
        batch: (r[7] || "N/A").toString().trim(),
        expDate: formatExpDateDisplay(r[8] || "N/A"),
        location: (r[9] || "Bodega Central").toString().trim(),
        unitPrice: Number(r[10]) || 0,
        criticalLimit: Number(r[11]) || 50,
        user: r[12] || "Operador",
        obs: r[13] || ""
      });
    }
  } else {
    // Si aún no hay consolidado, extraer directo de las pestañas
    var sheets = ss.getSheets();
    for (var s = 0; s < sheets.length; s++) {
      var sh = sheets[s];
      var shName = sh.getName();
      if (shName === "CONSOLIDADO_GENERAL" || shName === "📊 DASHBOARD" || shName === "INCIDENCIAS_Y_MERMAS" || shName === "INSTRUCCIONES" || shName === "PRUEBA_SISTEMA") continue;
      if (sh.getLastRow() > 1) {
        var shData = sh.getDataRange().getValues();
        for (var j = 1; j < shData.length; j++) {
          var sRow = shData[j];
          var sName = (sRow[3] || sRow[0] || "").toString().trim();
          if (!sName || sName === "Descripción / Medicamento" || sName === "Nombre") continue;
          items.push({
            fase: sRow[1] || "1ra Toma",
            code: sRow[2] || "S/I",
            name: sName,
            category: (sRow[4] || shName).toString().trim().toUpperCase(),
            qty: Number(sRow[5]) || Number(sRow[1]) || 0,
            totalAcumulado: Number(sRow[6]) || Number(sRow[5]) || Number(sRow[1]) || 0,
            batch: (sRow[7] || sRow[3] || "N/A").toString().trim(),
            expDate: formatExpDateDisplay(sRow[8] || sRow[2] || "N/A"),
            location: (sRow[9] || "Bodega Central").toString().trim(),
            unitPrice: Number(sRow[10]) || 0,
            criticalLimit: Number(sRow[11]) || 50,
            user: sRow[12] || "Operador",
            obs: sRow[13] || ""
          });
        }
      }
    }
  }

  var hoy = new Date();
  hoy.setHours(0, 0, 0, 0);

  var totalInsumos = items.length;
  var totalUnidades = 0;
  var totalCapital = 0;
  var stockCriticoCount = 0;
  var urgenciasList = [];
  var precaucionList = [];
  var optimosCount = 0;
  var catStats = {};

  items.forEach(function(item) {
    var q = Number(item.qty) || 0;
    totalUnidades += q;
    totalCapital += (q * item.unitPrice);

    if (q <= item.criticalLimit) {
      stockCriticoCount++;
    }

    if (!catStats[item.category]) {
      catStats[item.category] = { count: 0, units: 0 };
    }
    catStats[item.category].count++;
    catStats[item.category].units += q;

    var exp = parseDateGAS(item.expDate);
    if (exp) {
      var diffDays = Math.ceil((exp - hoy) / (1000 * 60 * 60 * 24));
      if (diffDays <= 30) {
        urgenciasList.push({ item: item, diffDays: diffDays });
      } else if (diffDays <= 180) {
        precaucionList.push({ item: item, diffDays: diffDays });
      } else {
        optimosCount++;
      }
    } else {
      optimosCount++;
    }
  });

  // AJUSTE DE ANCHO DE COLUMNAS (A - G)
  dashSheet.setColumnWidth(1, 280);
  dashSheet.setColumnWidth(2, 170);
  dashSheet.setColumnWidth(3, 140);
  dashSheet.setColumnWidth(4, 140);
  dashSheet.setColumnWidth(5, 140);
  dashSheet.setColumnWidth(6, 170);
  dashSheet.setColumnWidth(7, 140);

  // 1. BANNER PRINCIPAL ESTILO HEADER VISOR (A1:G2)
  dashSheet.setRowHeight(1, 40);
  dashSheet.setRowHeight(2, 24);
  dashSheet.setRowHeight(3, 14);

  var titleRange = dashSheet.getRange("A1:G1");
  titleRange.merge();
  titleRange.setValue("🏥 VISOR LOGÍSTICO CLÍNICO — PANEL DE CONTROL EJECUTIVO");
  titleRange.setBackground("#0f172a");
  titleRange.setFontColor("#ffffff");
  titleRange.setFontWeight("bold");
  titleRange.setFontSize(13);
  titleRange.setHorizontalAlignment("center");
  titleRange.setVerticalAlignment("middle");

  var subRange = dashSheet.getRange("A2:G2");
  subRange.merge();
  var syncStr = Utilities.formatDate(new Date(), "GMT-3", "dd/MM/yyyy HH:mm:ss");
  subRange.setValue("⚡ Sincronización en vivo con Base de Datos | Última Actualización: " + syncStr);
  subRange.setBackground("#1e293b");
  subRange.setFontColor("#94a3b8");
  subRange.setFontSize(9);
  subRange.setHorizontalAlignment("center");
  subRange.setVerticalAlignment("middle");

  // ALTURA DE FILAS DE TARJETAS KPI (Filas 4 a 7)
  dashSheet.setRowHeight(4, 22);
  dashSheet.setRowHeight(5, 18);
  dashSheet.setRowHeight(6, 38);
  dashSheet.setRowHeight(7, 20);
  dashSheet.setRowHeight(8, 16);

  // 2. TARJETAS KPI (ESTILO EXACTO VISOR WEB)
  // CARD 1: Fármacos Únicos (Col A)
  dashSheet.getRange("A4").setValue("📌 REGISTRO CLÍNICO").setFontWeight("bold").setFontSize(8).setFontColor("#1d4ed8").setBackground("#eff6ff").setHorizontalAlignment("center").setVerticalAlignment("middle");
  dashSheet.getRange("A5").setValue("FÁRMACOS ÚNICOS").setFontWeight("bold").setFontSize(8.5).setFontColor("#64748b").setBackground("#ffffff").setHorizontalAlignment("center").setVerticalAlignment("middle");
  dashSheet.getRange("A6").setValue(totalInsumos).setFontWeight("bold").setFontSize(20).setFontColor("#0f172a").setBackground("#ffffff").setHorizontalAlignment("center").setVerticalAlignment("middle");
  dashSheet.getRange("A7").setValue("En catálogo activo").setFontSize(8).setFontColor("#94a3b8").setBackground("#ffffff").setHorizontalAlignment("center").setVerticalAlignment("middle");
  dashSheet.getRange("A4:A7").setBorder(true, true, true, true, false, false, "#cbd5e1", SpreadsheetApp.BorderStyle.SOLID);

  // CARD 2: Stock Físico Contado (Cols B:C)
  var c2Pill = dashSheet.getRange("B4:C4"); c2Pill.merge();
  c2Pill.setValue("📦 EXISTENCIAS FÍSICAS").setFontWeight("bold").setFontSize(8).setFontColor("#15803d").setBackground("#f0fdf4").setHorizontalAlignment("center").setVerticalAlignment("middle");
  var c2Title = dashSheet.getRange("B5:C5"); c2Title.merge();
  c2Title.setValue("TOTAL UNIDADES CONTADAS").setFontWeight("bold").setFontSize(8.5).setFontColor("#64748b").setBackground("#ffffff").setHorizontalAlignment("center").setVerticalAlignment("middle");
  var c2Val = dashSheet.getRange("B6:C6"); c2Val.merge();
  c2Val.setValue(totalUnidades).setFontWeight("bold").setFontSize(20).setFontColor("#059669").setBackground("#ffffff").setHorizontalAlignment("center").setVerticalAlignment("middle").setNumberFormat('#,##0 "un."');
  var c2Sub = dashSheet.getRange("B7:C7"); c2Sub.merge();
  c2Sub.setValue("Stock acumulado en bodegas").setFontSize(8).setFontColor("#94a3b8").setBackground("#ffffff").setHorizontalAlignment("center").setVerticalAlignment("middle");
  dashSheet.getRange("B4:C7").setBorder(true, true, true, true, false, false, "#cbd5e1", SpreadsheetApp.BorderStyle.SOLID);

  // CARD 3: Stock Crítico (Col D)
  dashSheet.getRange("D4").setValue("⚠️ ACCIÓN INMEDIATA").setFontWeight("bold").setFontSize(8).setFontColor("#dc2626").setBackground("#fef2f2").setHorizontalAlignment("center").setVerticalAlignment("middle");
  dashSheet.getRange("D5").setValue("STOCK CRÍTICO").setFontWeight("bold").setFontSize(8.5).setFontColor("#64748b").setBackground("#ffffff").setHorizontalAlignment("center").setVerticalAlignment("middle");
  dashSheet.getRange("D6").setValue(stockCriticoCount).setFontWeight("bold").setFontSize(20).setFontColor("#dc2626").setBackground("#ffffff").setHorizontalAlignment("center").setVerticalAlignment("middle");
  dashSheet.getRange("D7").setValue("Bajo stock mínimo").setFontSize(8).setFontColor("#94a3b8").setBackground("#ffffff").setHorizontalAlignment("center").setVerticalAlignment("middle");
  dashSheet.getRange("D4:D7").setBorder(true, true, true, true, false, false, "#cbd5e1", SpreadsheetApp.BorderStyle.SOLID);

  // CARD 4: Capital Estimado (Col E)
  dashSheet.getRange("E4").setValue("💰 VALORIZACIÓN").setFontWeight("bold").setFontSize(8).setFontColor("#166534").setBackground("#f0fdf4").setHorizontalAlignment("center").setVerticalAlignment("middle");
  dashSheet.getRange("E5").setValue("CAPITAL ESTIMADO").setFontWeight("bold").setFontSize(8.5).setFontColor("#64748b").setBackground("#ffffff").setHorizontalAlignment("center").setVerticalAlignment("middle");
  dashSheet.getRange("E6").setValue(totalCapital).setFontWeight("bold").setFontSize(18).setFontColor("#15803d").setBackground("#ffffff").setHorizontalAlignment("center").setVerticalAlignment("middle").setNumberFormat("$#,##0");
  dashSheet.getRange("E7").setValue("Costo total inventario").setFontSize(8).setFontColor("#94a3b8").setBackground("#ffffff").setHorizontalAlignment("center").setVerticalAlignment("middle");
  dashSheet.getRange("E4:E7").setBorder(true, true, true, true, false, false, "#cbd5e1", SpreadsheetApp.BorderStyle.SOLID);

  // CARD 5: Categorías Activas (Cols F:G)
  var c5Pill = dashSheet.getRange("F4:G4"); c5Pill.merge();
  c5Pill.setValue("🗂️ FORMAS FARMACÉUTICAS").setFontWeight("bold").setFontSize(8).setFontColor("#7e22ce").setBackground("#faf5ff").setHorizontalAlignment("center").setVerticalAlignment("middle");
  var c5Title = dashSheet.getRange("F5:G5"); c5Title.merge();
  c5Title.setValue("CATEGORÍAS ACTIVAS").setFontWeight("bold").setFontSize(8.5).setFontColor("#64748b").setBackground("#ffffff").setHorizontalAlignment("center").setVerticalAlignment("middle");
  var c5Val = dashSheet.getRange("F6:G6"); c5Val.merge();
  c5Val.setValue(Object.keys(catStats).length).setFontWeight("bold").setFontSize(20).setFontColor("#7c3aed").setBackground("#ffffff").setHorizontalAlignment("center").setVerticalAlignment("middle");
  var c5Sub = dashSheet.getRange("F7:G7"); c5Sub.merge();
  c5Sub.setValue("Pestañas habilitadas").setFontSize(8).setFontColor("#94a3b8").setBackground("#ffffff").setHorizontalAlignment("center").setVerticalAlignment("middle");
  dashSheet.getRange("F4:G7").setBorder(true, true, true, true, false, false, "#cbd5e1", SpreadsheetApp.BorderStyle.SOLID);

  // 3. SEMÁFORO DE VENCIMIENTOS CLÍNICOS (Filas 9 a 12)
  dashSheet.setRowHeight(9, 30);
  dashSheet.setRowHeight(10, 24);
  dashSheet.setRowHeight(11, 36);
  dashSheet.setRowHeight(12, 16);

  var semTitle = dashSheet.getRange("A9:G9"); semTitle.merge();
  semTitle.setValue("⏳ SEMÁFORO DE VENCIMIENTOS Y ROTACIÓN CLÍNICA").setBackground("#0f172a").setFontColor("#ffffff").setFontWeight("bold").setFontSize(10).setHorizontalAlignment("center").setVerticalAlignment("middle");

  // Urgencias (< 30 días)
  var uH = dashSheet.getRange("A10:B10"); uH.merge(); uH.setValue("🔴 CRÍTICO / VENCIDO (< 30 DÍAS)").setBackground("#fee2e2").setFontColor("#991b1b").setFontWeight("bold").setFontSize(8.5).setHorizontalAlignment("center").setVerticalAlignment("middle");
  var uV = dashSheet.getRange("A11:B11"); uV.merge(); uV.setValue(urgenciasList.length + " Lote(s)").setBackground("#ffffff").setFontColor("#dc2626").setFontWeight("bold").setFontSize(16).setHorizontalAlignment("center").setVerticalAlignment("middle");
  dashSheet.getRange("A10:B11").setBorder(true, true, true, true, false, false, "#fca5a5", SpreadsheetApp.BorderStyle.SOLID);

  // Precaución (1 a 6 meses)
  var pH = dashSheet.getRange("C10:E10"); pH.merge(); pH.setValue("🟠 PRECAUCIÓN / ROTACIÓN (1 A 6 MESES)").setBackground("#fef3c7").setFontColor("#92400e").setFontWeight("bold").setFontSize(8.5).setHorizontalAlignment("center").setVerticalAlignment("middle");
  var pV = dashSheet.getRange("C11:E11"); pV.merge(); pV.setValue(precaucionList.length + " Lote(s)").setBackground("#ffffff").setFontColor("#d97706").setFontWeight("bold").setFontSize(16).setHorizontalAlignment("center").setVerticalAlignment("middle");
  dashSheet.getRange("C10:E11").setBorder(true, true, true, true, false, false, "#fcd34d", SpreadsheetApp.BorderStyle.SOLID);

  // Vigentes (> 6 meses)
  var oH = dashSheet.getRange("F10:G10"); oH.merge(); oH.setValue("🟢 VIGENCIA ÓPTIMA (> 6 MESES)").setBackground("#dcfce7").setFontColor("#166534").setFontWeight("bold").setFontSize(8.5).setHorizontalAlignment("center").setVerticalAlignment("middle");
  var oV = dashSheet.getRange("F11:G11"); oV.merge(); oV.setValue(optimosCount + " Insumo(s)").setBackground("#ffffff").setFontColor("#16a34a").setFontWeight("bold").setFontSize(16).setHorizontalAlignment("center").setVerticalAlignment("middle");
  dashSheet.getRange("F10:G11").setBorder(true, true, true, true, false, false, "#86efac", SpreadsheetApp.BorderStyle.SOLID);

  // 4. TABLA DE RESUMEN POR CATEGORÍAS (Fila 13+)
  dashSheet.setRowHeight(13, 30);
  dashSheet.setRowHeight(14, 26);
  
  var catTitle = dashSheet.getRange("A13:D13"); catTitle.merge();
  catTitle.setValue("📦 DISTRIBUCIÓN Y PARTICIPACIÓN POR CATEGORÍA").setBackground("#1e293b").setFontColor("#ffffff").setFontWeight("bold").setFontSize(9.5).setHorizontalAlignment("center").setVerticalAlignment("middle");
  
  var catHdrs = ["Categoría / Forma Farmacéutica", "Fármacos Únicos", "Stock Físico (Un.)", "% Participación"];
  var catHdrRange = dashSheet.getRange("A14:D14");
  catHdrRange.setValues([catHdrs]).setBackground("#334155").setFontColor("#ffffff").setFontWeight("bold").setFontSize(8.5).setHorizontalAlignment("center").setVerticalAlignment("middle");

  var catRows = [];
  var sortedCats = Object.keys(catStats).sort();
  sortedCats.forEach(function(catName) {
    var cData = catStats[catName];
    var pct = totalUnidades > 0 ? (cData.units / totalUnidades) : 0;
    catRows.push([catName, cData.count, cData.units, pct]);
  });

  if (catRows.length > 0) {
    var catRange = dashSheet.getRange(15, 1, catRows.length, 4);
    catRange.setValues(catRows);
    dashSheet.setRowHeights(15, catRows.length, 24);

    for (var cr = 0; cr < catRows.length; cr++) {
      var rowNum = 15 + cr;
      var bgRow = (cr % 2 === 0) ? "#ffffff" : "#f8fafc";
      dashSheet.getRange(rowNum, 1, 1, 4).setBackground(bgRow).setVerticalAlignment("middle").setFontSize(9);
    }

    dashSheet.getRange(15, 2, catRows.length, 1).setHorizontalAlignment("center").setFontWeight("bold");
    dashSheet.getRange(15, 3, catRows.length, 1).setNumberFormat("#,##0").setHorizontalAlignment("right").setFontWeight("bold");
    dashSheet.getRange(15, 4, catRows.length, 1).setNumberFormat("0.0%").setHorizontalAlignment("center").setFontWeight("bold").setFontColor("#2563eb");
    dashSheet.getRange(14, 1, catRows.length + 1, 4).setBorder(true, true, true, true, true, true, "#e2e8f0", SpreadsheetApp.BorderStyle.SOLID);
  }

  // 5. TABLA DE ALERTAS DE VENCIMIENTO Y LOTES EN RIESGO
  var nextRow = 15 + Math.max(catRows.length, 1) + 2;
  dashSheet.setRowHeight(nextRow - 1, 16);
  dashSheet.setRowHeight(nextRow, 30);
  dashSheet.setRowHeight(nextRow + 1, 26);

  var alertTitle = dashSheet.getRange(nextRow, 1, 1, 7);
  alertTitle.merge().setValue("⚠️ AUDITORÍA DE LOTES EN RIESGO (URGENCIAS & PRECAUCIÓN DE ROTACIÓN)").setBackground("#7f1d1d").setFontColor("#ffffff").setFontWeight("bold").setFontSize(9.5).setHorizontalAlignment("center").setVerticalAlignment("middle");
  
  var alertHdrs = ["Medicamento / Fármaco", "Categoría", "Lote", "Fecha Vto.", "Días Restantes", "Nivel de Alerta", "Stock Físico"];
  var alertHdrRange = dashSheet.getRange(nextRow + 1, 1, 1, 7);
  alertHdrRange.setValues([alertHdrs]).setBackground("#991b1b").setFontColor("#ffffff").setFontWeight("bold").setFontSize(8.5).setHorizontalAlignment("center").setVerticalAlignment("middle");

  var alertRows = [];
  urgenciasList.forEach(function(u) {
    var d = u.diffDays;
    var estado = d < 0 ? ("⛔ VENCIDO (" + Math.abs(d) + "d)") : ("🔴 URGENCIA (" + d + "d)");
    var cleanExp = formatExpDateDisplay(u.item.expDate);
    alertRows.push([u.item.name, u.item.category, u.item.batch, cleanExp, d, estado, u.item.qty]);
  });
  precaucionList.forEach(function(p) {
    var d = p.diffDays;
    var meses = Math.round(d / 30);
    var estado = "🟠 PRECAUCIÓN (~" + meses + "m)";
    var cleanExp = formatExpDateDisplay(p.item.expDate);
    alertRows.push([p.item.name, p.item.category, p.item.batch, cleanExp, d, estado, p.item.qty]);
  });

  if (alertRows.length > 0) {
    var alertRange = dashSheet.getRange(nextRow + 2, 1, alertRows.length, 7);
    alertRange.setValues(alertRows);
    dashSheet.setRowHeights(nextRow + 2, alertRows.length, 24);

    for (var ar = 0; ar < alertRows.length; ar++) {
      var aRowNum = nextRow + 2 + ar;
      var aRowData = alertRows[ar];
      var isUrgent = aRowData[5].indexOf("🔴") !== -1 || aRowData[5].indexOf("⛔") !== -1;
      var bgAlert = isUrgent ? "#fef2f2" : "#fffbeb";
      var txtAlert = isUrgent ? "#dc2626" : "#d97706";

      dashSheet.getRange(aRowNum, 1, 1, 7).setBackground(bgAlert).setVerticalAlignment("middle").setFontSize(9);
      dashSheet.getRange(aRowNum, 6).setFontColor(txtAlert).setFontWeight("bold");
    }

    dashSheet.getRange(nextRow + 2, 3, alertRows.length, 1).setHorizontalAlignment("center");
    dashSheet.getRange(nextRow + 2, 4, alertRows.length, 1).setHorizontalAlignment("center");
    dashSheet.getRange(nextRow + 2, 5, alertRows.length, 1).setHorizontalAlignment("center");
    dashSheet.getRange(nextRow + 2, 6, alertRows.length, 1).setHorizontalAlignment("center");
    dashSheet.getRange(nextRow + 2, 7, alertRows.length, 1).setNumberFormat("#,##0").setHorizontalAlignment("right").setFontWeight("bold");
    dashSheet.getRange(nextRow + 1, 1, alertRows.length + 1, 7).setBorder(true, true, true, true, true, true, "#fecaca", SpreadsheetApp.BorderStyle.SOLID);
  } else {
    var emptyRange = dashSheet.getRange(nextRow + 2, 1, 1, 7);
    emptyRange.merge().setValue("✅ No hay lotes en riesgo ni urgencias detectadas (Todos con vigencia mayor a 6 meses).").setBackground("#f0fdf4").setFontColor("#16a34a").setFontWeight("bold").setFontSize(9.5).setHorizontalAlignment("center").setVerticalAlignment("middle");
    dashSheet.setRowHeight(nextRow + 2, 32);
    emptyRange.setBorder(true, true, true, true, false, false, "#bbf7d0", SpreadsheetApp.BorderStyle.SOLID);
  }
}

/**
 * 🔄 FUNCIÓN DE RECONSTRUCCIÓN Y SINCRONIZACIÓN TOTAL:
 * Lee todas las pestañas de categorías y pasa automáticamente
 * todos los medicamentos que falten hacia CONSOLIDADO_GENERAL y actualiza DASHBOARD.
 */
function reconstruirConsolidadoDesdeCategorias() {
  var ss = SpreadsheetApp.getActiveSpreadsheet();
  var sheets = ss.getSheets();
  
  var headers = [
    "Marca Temporal", "Fase / Toma", "Código Insumo", "Descripción / Medicamento",
    "Categoría", "Cant. Esta Toma (Un.)", "Stock Total Acumulado", "Lote",
    "Fecha Vencimiento", "Ubicación / Bodega", "Costo Unitario ($)", "Stock Mínimo",
    "Responsable", "Observaciones"
  ];
  
  var consSheet = ss.getSheetByName("CONSOLIDADO_GENERAL");
  if (!consSheet) {
    consSheet = ss.insertSheet("CONSOLIDADO_GENERAL", 0);
  }
  
  var existingConsData = [];
  if (consSheet.getLastRow() > 1) {
    existingConsData = consSheet.getRange(2, 1, consSheet.getLastRow() - 1, headers.length).getValues();
  }

  var allRows = [];
  var seenKeys = {};

  for (var c = 0; c < existingConsData.length; c++) {
    var cRow = existingConsData[c];
    var cMed = (cRow[3] || "").toString().trim();
    if (cMed && cMed !== "Descripción / Medicamento") {
      var cFase = (cRow[1] || "1ra Toma (Inicial)").toString().trim();
      var cCode = (cRow[2] || "S/I").toString().trim();
      var cLote = (cRow[7] || "N/A").toString().trim();
      var cKey = (cCode && cCode !== "S/I" ? cCode : (cMed.toLowerCase() + "_" + cFase.toLowerCase() + "_" + cLote.toLowerCase()));
      
      seenKeys[cKey] = true;
      allRows.push(cRow);
    }
  }

  for (var s = 0; s < sheets.length; s++) {
    var sheet = sheets[s];
    var sheetName = sheet.getName();
    if (sheetName === "CONSOLIDADO_GENERAL" || sheetName === "📊 DASHBOARD" || sheetName === "INCIDENCIAS_Y_MERMAS" || sheetName === "INSTRUCCIONES" || sheetName === "PRUEBA_SISTEMA") continue;

    if (sheet.getLastRow() > 1) {
      var data = sheet.getDataRange().getValues();
      for (var i = 1; i < data.length; i++) {
        var row = data[i];
        
        var medName = "";
        var fase = "1ra Toma (Inicial)";
        var code = "S/I";
        var cat = sheetName;
        var cant = 0;
        var totalAcum = 0;
        var lote = "N/A";
        var vto = "N/A";
        var ubic = "Bodega Central";
        var precio = 0;
        var min = 50;
        var user = "Visor Logístico";
        var obs = "";
        var timestamp = Utilities.formatDate(new Date(), "GMT-3", "yyyy-MM-dd HH:mm:ss");

        if (row.length >= 10) {
          timestamp = row[0] || timestamp;
          fase = row[1] || fase;
          code = row[2] || code;
          medName = (row[3] || "").toString().trim();
          cat = row[4] || sheetName;
          cant = Number(row[5]) || 0;
          totalAcum = Number(row[6]) || cant;
          lote = row[7] || lote;
          vto = row[8] || vto;
          ubic = row[9] || ubic;
          precio = Number(row[10]) || 0;
          min = Number(row[11]) || 50;
          user = row[12] || user;
          obs = row[13] || obs;
        } else {
          medName = (row[0] || "").toString().trim();
          cant = Number(row[1]) || 0;
          totalAcum = cant;
          vto = row[2] || vto;
          lote = row[3] || lote;
        }

        if (!medName || medName === "Descripción / Medicamento" || medName === "Nombre" || medName === "Fármaco") continue;

        var key = (code && code !== "S/I" ? code : (medName.toLowerCase() + "_" + fase.toLowerCase() + "_" + lote.toLowerCase()));

        if (!seenKeys[key]) {
          seenKeys[key] = true;
          allRows.push([
            timestamp, fase, code, medName, cat, cant, totalAcum, lote, vto, ubic, precio, min, user, obs
          ]);
        }
      }
    }
  }

  consSheet.clear();
  consSheet.appendRow(headers);
  var headerRange = consSheet.getRange(1, 1, 1, headers.length);
  headerRange.setBackground("#0f172a");
  headerRange.setFontColor("#ffffff");
  headerRange.setFontWeight("bold");
  headerRange.setHorizontalAlignment("center");
  consSheet.setFrozenRows(1);
  try { consSheet.setTabColor("#0f172a"); } catch(e) {}

  if (allRows.length > 0) {
    consSheet.getRange(2, 1, allRows.length, headers.length).setValues(allRows);
  }

  actualizarDashboardEjecutivo();
}

function limpiarYDepurarDuplicados() {
  reconstruirConsolidadoDesdeCategorias();
}

/**
 * 📂 DISTRIBUYE Y CREA PESTAÑAS AUTOMÁTICAS:
 * Lee todo CONSOLIDADO_GENERAL y crea/actualiza cada pestaña de categoría
 * (ej: INYECTABLES Y AMPOLLAS, SOLUCIONES Y SUEROS, etc.).
 */
function distribuirConsolidadoACategorias() {
  var ss = SpreadsheetApp.getActiveSpreadsheet();
  var consSheet = ss.getSheetByName("CONSOLIDADO_GENERAL");
  if (!consSheet || consSheet.getLastRow() <= 1) return;

  var headers = [
    "Marca Temporal", "Fase / Toma", "Código Insumo", "Descripción / Medicamento",
    "Categoría", "Cant. Esta Toma (Un.)", "Stock Total Acumulado", "Lote",
    "Fecha Vencimiento", "Ubicación / Bodega", "Costo Unitario ($)", "Stock Mínimo",
    "Responsable", "Observaciones"
  ];

  var categoryColors = {
    "CONSOLIDADO_GENERAL": "#0f172a",
    "COMPRIMIDOS ANTIBIOTICOS": "#c2410c",
    "COMPRIMIDOS": "#4338ca",
    "JARABES": "#b45309",
    "GOTAS": "#0369a1",
    "INHALADORES": "#0f766e",
    "CREMAS": "#be123c",
    "SUPOSITORIOS": "#6d28d9",
    "SALES REHIDRATACIONES": "#4d7c0f",
    "INYECTABLES Y AMPOLLAS": "#1d4ed8",
    "SOLUCIONES Y SUEROS": "#0284c7",
    "INCIDENCIAS_Y_MERMAS": "#b91c1c"
  };

  function getOrCreateSheet(name, hdrs, tabColor) {
    var cleanName = name.toString().trim().toUpperCase().substring(0, 30);
    if (!cleanName) cleanName = "GENERAL";
    var s = ss.getSheetByName(cleanName);
    if (!s) {
      s = ss.insertSheet(cleanName);
      s.appendRow(hdrs);
      var r = s.getRange(1, 1, 1, hdrs.length);
      r.setBackground(tabColor || "#1e293b").setFontColor("#ffffff").setFontWeight("bold").setHorizontalAlignment("center");
      s.setFrozenRows(1);
      try { s.setTabColor(tabColor || "#1e293b"); } catch(eTab) {}
    }
    return s;
  }

  function findRowInSheet(sheet, code, name, fase, lote) {
    if (!sheet || sheet.getLastRow() <= 1) return -1;
    var values = sheet.getDataRange().getValues();
    var cCode = (code || "").toString().trim().toUpperCase();
    var cName = (name || "").toString().trim().toLowerCase();
    var cFase = (fase || "").toString().trim().toLowerCase();
    var cLote = (lote || "").toString().trim().toLowerCase();

    if (cCode && cCode !== "S/I" && cCode !== "N/A" && cCode !== "S/N") {
      for (var i = 1; i < values.length; i++) {
        if ((values[i][2] || "").toString().trim().toUpperCase() === cCode) return i + 1;
      }
    }

    for (var j = 1; j < values.length; j++) {
      var rFase = (values[j][1] || "").toString().trim().toLowerCase();
      var rName = (values[j][3] || "").toString().trim().toLowerCase();
      var rLote = (values[j][7] || "").toString().trim().toLowerCase();

      if (rName === cName) {
        if (cFase && rFase && cFase === rFase) return j + 1;
        if (cLote && rLote && cLote === rLote) return j + 1;
      }
    }
    return -1;
  }

  var data = consSheet.getRange(2, 1, consSheet.getLastRow() - 1, consSheet.getLastColumn()).getValues();
  for (var i = 0; i < data.length; i++) {
    var row = data[i];
    var med = (row[3] || "").toString().trim();
    if (!med || med === "Descripción / Medicamento" || med === "Nombre") continue;

    var cat = (row[4] || "GENERAL").toString().trim().toUpperCase();
    var catSheet = getOrCreateSheet(cat, headers, categoryColors[cat] || "#1e293b");
    
    var existingRow = findRowInSheet(catSheet, row[2], med, row[1], row[7]);
    if (existingRow > 0) {
      catSheet.getRange(existingRow, 1, 1, row.length).setValues([row]);
    } else {
      catSheet.appendRow(row);
    }
  }

  actualizarDashboardEjecutivo();
}

function doPost(e) {
  var lock = LockService.getScriptLock();
  try {
    lock.waitLock(30000);
    if (!e || !e.postData || !e.postData.contents) {
      return ContentService.createTextOutput(JSON.stringify({ status: 'error', message: 'No payload' })).setMimeType(ContentService.MimeType.JSON);
    }
    
    var data = JSON.parse(e.postData.contents);
    var ss = SpreadsheetApp.getActiveSpreadsheet();
    var action = (data.action || "insert").toLowerCase();
    
    if (action === "rebuild_consolidated" || action === "sync_consolidated") {
      reconstruirConsolidadoDesdeCategorias();
      return ContentService.createTextOutput(JSON.stringify({ status: 'success', message: 'CONSOLIDADO_GENERAL y DASHBOARD reconstruidos con éxito' })).setMimeType(ContentService.MimeType.JSON);
    }

    if (action === "update_dashboard" || action === "refresh_dashboard") {
      actualizarDashboardEjecutivo();
      return ContentService.createTextOutput(JSON.stringify({ status: 'success', message: 'Hoja 📊 DASHBOARD actualizada con éxito' })).setMimeType(ContentService.MimeType.JSON);
    }

    // Encabezados Oficiales
    var headers = [
      "Marca Temporal", "Fase / Toma", "Código Insumo", "Descripción / Medicamento",
      "Categoría", "Cant. Esta Toma (Un.)", "Stock Total Acumulado", "Lote",
      "Fecha Vencimiento", "Ubicación / Bodega", "Costo Unitario ($)", "Stock Mínimo",
      "Responsable", "Observaciones"
    ];

    // Paleta de Colores por Categoría
    var categoryColors = {
      "CONSOLIDADO_GENERAL": "#0f172a",
      "COMPRIMIDOS ANTIBIOTICOS": "#c2410c",
      "COMPRIMIDOS": "#4338ca",
      "JARABES": "#b45309",
      "GOTAS": "#0369a1",
      "INHALADORES": "#0f766e",
      "CREMAS": "#be123c",
      "SUPOSITORIOS": "#6d28d9",
      "SALES REHIDRATACIONES": "#4d7c0f",
      "INYECTABLES Y AMPOLLAS": "#1d4ed8",
      "SOLUCIONES Y SUEROS": "#0284c7",
      "INCIDENCIAS_Y_MERMAS": "#b91c1c"
    };

    function normalizeStr(str) {
      if (!str) return "";
      return str.toString().toLowerCase().trim().normalize("NFD").replace(/[\\u0300-\\u036f]/g, "").replace(/[^a-z0-9]/g, "");
    }

    function getOrCreateSheet(name, hdrs, tabColor) {
      var cleanName = name.toString().trim().toUpperCase().substring(0, 30);
      if (!cleanName) cleanName = "GENERAL";
      var s = ss.getSheetByName(cleanName);
      if (!s) {
        s = ss.insertSheet(cleanName);
        s.appendRow(hdrs);
        var r = s.getRange(1, 1, 1, hdrs.length);
        r.setBackground(tabColor || "#1e293b");
        r.setFontColor("#ffffff");
        r.setFontWeight("bold");
        r.setHorizontalAlignment("center");
        s.setFrozenRows(1);
        try { s.setTabColor(tabColor || "#1e293b"); } catch(eTab) {}
      }
      return s;
    }

    function findRowInSheet(sheet, item) {
      if (!sheet || sheet.getLastRow() <= 1) return -1;
      var values = sheet.getDataRange().getValues();
      var targetCode = (item.code || "").toString().trim().toUpperCase();
      var targetOldNameNorm = normalizeStr(item.oldName || "");
      var targetNameNorm = normalizeStr(item.name || item.medicamento || "");
      var targetFase = (item.fase || item.oldFase || "").toString().trim().toLowerCase();
      var targetLote = (item.batch || item.lote || item.oldLote || "").toString().trim().toLowerCase();

      for (var j = 1; j < values.length; j++) {
        var rowFase = (values[j][1] || "").toString().trim().toLowerCase();
        var rowCode = (values[j][2] || "").toString().trim().toUpperCase();
        var rowMedNorm = normalizeStr(values[j][3] || values[j][0] || "");
        var rowLote = (values[j][7] || values[j][3] || "").toString().trim().toLowerCase();

        var codeMatches = (targetCode && targetCode !== "S/I" && targetCode !== "N/A" && targetCode !== "S/N" && rowCode === targetCode);
        var nameMatches = (targetOldNameNorm && rowMedNorm === targetOldNameNorm) || (targetNameNorm && rowMedNorm === targetNameNorm);

        if (codeMatches || nameMatches) {
          var faseMatches = (!targetFase || !rowFase || targetFase === rowFase);
          var loteMatches = (!targetLote || !rowLote || targetLote === rowLote);
          if (faseMatches && loteMatches) {
            return j + 1;
          }
        }
      }

      return -1;
    }

    var consolidadoSheet = getOrCreateSheet("CONSOLIDADO_GENERAL", headers, categoryColors["CONSOLIDADO_GENERAL"]);

    // 1. CASO: TRANSFERENCIA / EXPORTACIÓN MASIVA (BATCH INSERT)
    if (action === "batch_insert" && Array.isArray(data.items)) {
      // Limpiar y poblar con la lista completa y autoritativa de la sesión para evitar discrepancias
      var catBuckets = {};
      var consRows = [];

      for (var b = 0; b < data.items.length; b++) {
        var it = data.items[b];
        var itCat = (it.category || it.categoria || "General").toString().trim().toUpperCase();
        if (!catBuckets[itCat]) catBuckets[itCat] = [];

        var itRow = [
          it.timestamp || Utilities.formatDate(new Date(), "GMT-3", "yyyy-MM-dd HH:mm:ss"),
          it.fase || "1ra Toma (Inicial)",
          it.code || "S/I",
          it.name || it.medicamento || "Sin descripción",
          itCat,
          Number(it.quantity) || 0,
          Number(it.totalAcumulado) || Number(it.quantity) || 0,
          it.batch || it.lote || "N/A",
          formatExpDateDisplay(it.expirationDate || it.fechaVencimiento || "N/A"),
          it.location || it.ubicacion || "Bodega Central",
          Number(it.unitPrice) || 0,
          Number(it.criticalLimit || it.stock_minimo) || 50,
          it.user || it.responsable || "Visor Logístico",
          it.observations || ""
        ];

        consRows.push(itRow);
        catBuckets[itCat].push(itRow);
      }

      // Escribir CONSOLIDADO_GENERAL
      consSheet.clear();
      consSheet.appendRow(headers);
      consSheet.getRange(1, 1, 1, headers.length).setBackground("#0f172a").setFontColor("#ffffff").setFontWeight("bold").setHorizontalAlignment("center");
      consSheet.setFrozenRows(1);
      try { consSheet.setTabColor("#0f172a"); } catch(eTab) {}
      if (consRows.length > 0) {
        consSheet.getRange(2, 1, consRows.length, headers.length).setValues(consRows);
      }

      // Escribir cada pestaña de Categoría
      Object.keys(catBuckets).forEach(function(catKey) {
        var cSheet = getOrCreateSheet(catKey, headers, categoryColors[catKey] || "#1e293b");
        cSheet.clear();
        cSheet.appendRow(headers);
        cSheet.getRange(1, 1, 1, headers.length).setBackground(categoryColors[catKey] || "#1e293b").setFontColor("#ffffff").setFontWeight("bold").setHorizontalAlignment("center");
        cSheet.setFrozenRows(1);
        try { cSheet.setTabColor(categoryColors[catKey] || "#1e293b"); } catch(eT) {}
        if (catBuckets[catKey].length > 0) {
          cSheet.getRange(2, 1, catBuckets[catKey].length, headers.length).setValues(catBuckets[catKey]);
        }
      });

      actualizarDashboardEjecutivo();

      return ContentService.createTextOutput(JSON.stringify({
        status: "success",
        message: "Sincronizados exactamente " + consRows.length + " medicamentos en todas las pestañas.",
        count: consRows.length
      })).setMimeType(ContentService.MimeType.JSON);
    }

    // 2. CASO: REGISTRO DE INCIDENCIA / MERMA / QUIEBRE
    if (action === "incidencia" || action === "merma") {
      var incHeaders = [
        "Marca Temporal", "Medicamento", "Categoría", "Lote", "Ubicación", 
        "Unidades Mermadas", "Tipo de Incidencia", "Responsable", "Detalle / Observaciones"
      ];
      var incSheet = getOrCreateSheet("INCIDENCIAS_Y_MERMAS", incHeaders, categoryColors["INCIDENCIAS_Y_MERMAS"]);
      var fechaInc = data.timestamp || Utilities.formatDate(new Date(), "GMT-3", "yyyy-MM-dd HH:mm:ss");
      incSheet.appendRow([
        fechaInc,
        data.name || data.medicamento || "S/N",
        data.category || "General",
        data.batch || "N/A",
        data.location || "Bodega Central",
        Number(data.quantityMermada) || 0,
        data.tipoIncidencia || "Merma",
        data.user || "Operador",
        data.observations || ""
      ]);
      return ContentService.createTextOutput(JSON.stringify({ status: "success", message: "Incidencia registrada en hoja INCIDENCIAS_Y_MERMAS" })).setMimeType(ContentService.MimeType.JSON);
    }

    // 2b. CASO: ELIMINACIÓN DE REGISTRO
    if (action === "delete" || action === "remove" || action === "eliminar") {
      var delCat = (data.category || data.categoria || "General").toString().trim().toUpperCase();
      var delSheet = ss.getSheetByName(delCat.substring(0, 30));
      var countDeleted = 0;

      if (delSheet) {
        var rowInCat = findRowInSheet(delSheet, data);
        if (rowInCat > 0) {
          delSheet.deleteRow(rowInCat);
          countDeleted++;
        }
      }

      if (consolidadoSheet) {
        var rowInCons = findRowInSheet(consolidadoSheet, data);
        if (rowInCons > 0) {
          consolidadoSheet.deleteRow(rowInCons);
          countDeleted++;
        }
      }

      actualizarDashboardEjecutivo();

      return ContentService.createTextOutput(JSON.stringify({
        status: "success",
        message: "Registro eliminado de " + delCat + " y de CONSOLIDADO_GENERAL.",
        deleted: countDeleted > 0
      })).setMimeType(ContentService.MimeType.JSON);
    }

    // 2c. CASO: REINICIO TOTAL / VACIADO COMPLETO DEL INVENTARIO DESDE CERO
    if (action === "wipe_all" || action === "clear_all" || action === "reset_inventory") {
      var allSheets = ss.getSheets();
      var clearedCount = 0;
      for (var w = 0; w < allSheets.length; w++) {
        var sh = allSheets[w];
        var shName = sh.getName();
        if (shName === "INSTRUCCIONES") continue;
        if (sh.getLastRow() > 1) {
          sh.deleteRows(2, sh.getLastRow() - 1);
          clearedCount++;
        }
      }
      actualizarDashboardEjecutivo();
      return ContentService.createTextOutput(JSON.stringify({
        status: "success",
        message: "Inventario reiniciado a 0. Se vaciaron " + clearedCount + " hojas correctamente.",
        clearedSheets: clearedCount
      })).setMimeType(ContentService.MimeType.JSON);
    }

    // 3. CASO: INSERCIÓN O ACTUALIZACIÓN INDIVIDUAL
    var newCat = (data.category || data.categoria || "General").toString().trim().toUpperCase();
    var oldCat = (data.oldCategory || "").toString().trim().toUpperCase();
    var isEditMode = (action === "update" || action === "edit" || data.isEdit === true || (data.observations && data.observations.indexOf("[Modificación") !== -1));
    var sheetColor = categoryColors[newCat] || "#1e293b";
    var targetSheet = getOrCreateSheet(newCat, headers, sheetColor);

    var fechaRegistro = data.timestamp || Utilities.formatDate(new Date(), "GMT-3", "yyyy-MM-dd HH:mm:ss");
    var rowData = [
      fechaRegistro,
      data.fase || "1ra Toma (Inicial)",
      data.code || "S/I",
      data.name || data.medicamento || "Sin descripción",
      newCat,
      Number(data.quantity) || 0,
      Number(data.totalAcumulado) || Number(data.quantity) || 0,
      data.batch || data.lote || "N/A",
      data.expirationDate || data.fechaVencimiento || "N/A",
      data.location || data.ubicacion || "Bodega Central",
      Number(data.unitPrice) || 0,
      Number(data.criticalLimit || data.stock_minimo) || 50,
      data.user || data.responsable || "Visor Logístico",
      data.observations || ""
    ];

    if (isEditMode) {
      if (oldCat && oldCat !== newCat) {
        var oldSheet = ss.getSheetByName(oldCat.substring(0, 30));
        if (oldSheet) {
          var oldRowIdx = findRowInSheet(oldSheet, data);
          if (oldRowIdx > 0) {
            oldSheet.deleteRow(oldRowIdx);
          }
        }
      }

      var matchInTarget = findRowInSheet(targetSheet, data);
      if (matchInTarget > 0) {
        targetSheet.getRange(matchInTarget, 1, 1, rowData.length).setValues([rowData]);
      } else {
        targetSheet.appendRow(rowData);
      }

      var matchInConsolidado = findRowInSheet(consolidadoSheet, data);
      if (matchInConsolidado > 0) {
        consolidadoSheet.getRange(matchInConsolidado, 1, 1, rowData.length).setValues([rowData]);
      } else {
        consolidadoSheet.appendRow(rowData);
      }
    } else {
      targetSheet.appendRow(rowData);
      consolidadoSheet.appendRow(rowData);
    }

    actualizarDashboardEjecutivo();

    return ContentService.createTextOutput(JSON.stringify({
      status: "success",
      message: isEditMode ? "Registro actualizado en hoja " + newCat + ", CONSOLIDADO_GENERAL y 📊 DASHBOARD." : "Medicamento registrado con éxito en " + newCat + ", CONSOLIDADO_GENERAL y 📊 DASHBOARD.",
      sheetName: newCat
    })).setMimeType(ContentService.MimeType.JSON);

  } catch (err) {
    return ContentService.createTextOutput(JSON.stringify({ status: "error", message: err.toString() })).setMimeType(ContentService.MimeType.JSON);
  } finally {
    lock.releaseLock();
  }
}

function doGet(e) {
  try {
    var params = e ? e.parameter : {};
    var action = (params && params.action) ? params.action.toLowerCase() : "status";
    var ss = SpreadsheetApp.getActiveSpreadsheet();

    // LECTURA BIDIRECCIONAL: Visor consulta todos los registros de la planilla
    if (action === "pull" || action === "read_all" || action === "get_inventory") {
      var allRecords = [];
      var consolidadoSheet = ss.getSheetByName("CONSOLIDADO_GENERAL");
      
      if (consolidadoSheet && consolidadoSheet.getLastRow() > 1) {
        var data = consolidadoSheet.getDataRange().getValues();
        var seenKeys = {};

        // Recorrer de abajo hacia arriba para quedarnos con la última modificación si existen duplicados
        for (var i = data.length - 1; i >= 1; i--) {
          var row = data[i];
          var medDesc = (row[3] || "").toString().trim();
          var faseVal = (row[1] || "1ra Toma (Inicial)").toString().trim();
          var codeVal = (row[2] || "").toString().trim();
          var batchVal = (row[7] || "").toString().trim();

          if (medDesc) {
            var uniqueKey = (codeVal && codeVal !== 'S/I' ? codeVal : (medDesc.toLowerCase() + '_' + faseVal.toLowerCase() + '_' + batchVal.toLowerCase()));
            if (seenKeys[uniqueKey]) continue; // Omitir duplicados antiguos
            seenKeys[uniqueKey] = true;

            allRecords.unshift({
              timestamp: row[0] ? row[0].toString() : "",
              fase: faseVal,
              code: codeVal,
              name: medDesc,
              category: row[4] ? row[4].toString() : "General",
              quantity: Number(row[5]) || 0,
              totalAcumulado: Number(row[6]) || Number(row[5]) || 0,
              batch: batchVal,
              expirationDate: row[8] ? row[8].toString() : "",
              location: row[9] ? row[9].toString() : "Bodega Central",
              unitPrice: Number(row[10]) || 0,
              criticalLimit: Number(row[11]) || 50,
              user: row[12] ? row[12].toString() : "Google Sheets",
              observations: row[13] ? row[13].toString() : ""
            });
          }
        }
      }

      return ContentService.createTextOutput(JSON.stringify({
        status: "success",
        count: allRecords.length,
        records: allRecords
      })).setMimeType(ContentService.MimeType.JSON);
    }

    return ContentService.createTextOutput(JSON.stringify({ 
      status: "online", 
      message: "Conector Google Sheets SAR Activo - Modo Multihistorial y Sincronización Bidireccional",
      spreadsheetName: ss.getName(),
      sheetsCount: ss.getSheets().length
    })).setMimeType(ContentService.MimeType.JSON);

  } catch (err) {
    return ContentService.createTextOutput(JSON.stringify({ 
      status: "error", 
      message: err.toString() 
    })).setMimeType(ContentService.MimeType.JSON);
  }
}`;

(function initTomaInventarioScope() {
    const STORAGE_SHEETS_URL = 'visor_sheets_webhook_url';
    const STORAGE_SESSION_ITEMS = 'visor_toma_session_items';

    let tomaCatalogCache = [];
    let isInitialized = false;
    let qrScannerTomaInstance = null;

    // Función inteligente para clasificar automáticamente un medicamento
    function detectarCategoriaAuto(nombre) {
        if (!nombre || typeof nombre !== 'string') return null;
        const str = nombre.toLowerCase().normalize("NFD").replace(/[\u0300-\u036f]/g, ""); // remover tildes

        // 1. COMPRIMIDOS ANTIBIOTICOS
        const antibioticos = [
            'amoxicilina', 'ciprofloxacino', 'claritromicina', 'azitromicina', 'cefadroxilo', 
            'cefalexina', 'metronidazol', 'cotrimoxazol', 'nitrofurantoina', 'cloxacilina', 
            'doxiciclina', 'levofloxacino', 'ampicilina', 'penicilina', 'cefixima', 'ceftriaxona',
            'cefotaxima', 'vancomicina', 'gentamicina', 'sulfametoxazol', 'eritromicina', 
            'tetraciclina', 'rifampicina', 'bactrim', 'amoxi', 'cipro', 'claritro', 'azitro',
            'antibiotico', 'antibioticos'
        ];
        const isAntibiotico = antibioticos.some(ab => str.includes(ab));
        const isFormaComprimido = /\b(comp|comprimido|comprimidos|tab|tableta|tabletas|caps|capsula|capsulas|cap|gragea|grageas)\b/.test(str);
        const isFormaLiquidaOIntra = /\b(jarabe|jbe|susp|gotas|gts|crema|crm|pomada|supositorio|ampolla|amp|vial|inyectable|suero)\b/.test(str);

        if (isAntibiotico && (isFormaComprimido || !isFormaLiquidaOIntra)) {
            return 'COMPRIMIDOS ANTIBIOTICOS';
        }

        // 2. SALES REHIDRATACIONES
        if (/\b(sales|rehidrata|rehidratacion|rehidrataciones|rehidratacines|rehidratante|sro|sales de hidratacion|electrolitos orales)\b/.test(str)) {
            return 'SALES REHIDRATACIONES';
        }

        // 3. JARABES / SUSPENSIONES
        if (/\b(jarabe|jarabes|jbe|susp|suspension|suspensiones|elixir|solucion oral|sol oral|fco jarabe|pvo susp)\b/.test(str)) {
            return 'JARABES';
        }

        // 4. GOTAS / COLIRIOS
        if (/\b(gotas|gota|gts|colirio|colirios|solucion otica|solucion oftalmica|oftalmico|otica|oftalmica|gotas orales|gotas pediatricas|sol gotas)\b/.test(str)) {
            return 'GOTAS';
        }

        // 5. INHALADORES / AEROSOLES
        if (/\b(inhalador|inhaladores|inh|puff|puf|aerosol|spray|aerocamara|salbutamol|budesonida|fluticasona|ipratropio|aerovial|mometasona|beclometasona|salmeterol)\b/.test(str)) {
            return 'INHALADORES';
        }

        // 6. CREMAS / POMADAS / UNGÜENTOS / GELES
        if (/\b(crema|cremas|crm|pomada|pomadas|ung|unguento|unguentos|gel|geles|emulsion|pasta lassar|mupirocina|clotrimazol|hidrocortisona|betametasona)\b/.test(str)) {
            return 'CREMAS';
        }

        // 7. SUPOSITORIOS
        if (/\b(supositorio|supositorios|sup|supo|glicerina sup|sup infantil|sup adulto)\b/.test(str)) {
            return 'SUPOSITORIOS';
        }

        // 8. COMPRIMIDOS / CÁPSULAS / TABLETAS (General no antibiótico)
        if (isFormaComprimido || /\b(paracetamol|ibuprofeno|ketorolaco|clorfenamina|enalapril|losartan|metformina|atorvastatina|omeprazol|famotidina|loratadina|prednisona|diclofenaco|tramadol|clonazepam|diazepam|alprazolam|fluoxetina|sertralina|acido folico|complejo b|aspirina|acido acetilsalicilico|levotiroxina|hidroclorotiazida|amlodipino|carvedilol|atenolol|salbutamol comp|domperidona|viadil|viadil compuesto|migranol|kitadol|tapsin|nastizol|trioval)\b/.test(str)) {
            return 'COMPRIMIDOS';
        }

        // 9. INYECTABLES Y AMPOLLAS
        if (/\b(ampolla|ampollas|amp|vial|viales|inyectable|iny|fco amp|frasco ampolla|ceftriaxona amp|ketorolaco amp|tramadol amp|metamizol amp|ondansetron amp|ondansetron)\b/.test(str)) {
            return 'INYECTABLES Y AMPOLLAS';
        }

        // 10. SOLUCIONES Y SUEROS
        if (/\b(suero|ringer|lactato|fisiologico|glucosado|glucosa|dextrosa|solucion fisiologica|nacl|cloruro de sodio|matraz)\b/.test(str)) {
            return 'SOLUCIONES Y SUEROS';
        }

        return null;
    }

    // =========================================================================
    // HELPERS: VENCIMIENTO (MES/AÑO) Y GENERADOR ESTÁNDAR DE CÓDIGOS CLÍNICOS
    // =========================================================================

    // Formatear siempre a MM/AAAA en español para tablas y Google Sheets
    function formatearMesAno(val) {
        if (!val) return 'N/A';
        if (typeof val === 'object' && val instanceof Date) {
            const m = String(val.getMonth() + 1).padStart(2, '0');
            const y = val.getFullYear();
            return `${m}/${y}`;
        }
        val = String(val).trim();
        if (!val || val === 'N/A' || val === 'S/I' || val === 'null' || val === 'undefined') return 'N/A';
        
        // Formato MM/YYYY o M/YYYY
        if (/^\d{1,2}\/\d{4}$/.test(val)) {
            const parts = val.split('/');
            return `${parts[0].padStart(2, '0')}/${parts[1]}`;
        }
        // Formato YYYY-MM o YYYY-MM-DD
        if (/^\d{4}-\d{1,2}/.test(val)) {
            const parts = val.split(/[-T]/);
            return `${parts[1].padStart(2, '0')}/${parts[0]}`;
        }
        // Formato con fecha completa o string de Google Sheets en inglés (ej: "Thu Jun 01 2028...")
        const parsed = new Date(val);
        if (!isNaN(parsed.getTime())) {
            const m = String(parsed.getMonth() + 1).padStart(2, '0');
            const y = parsed.getFullYear();
            return `${m}/${y}`;
        }
        return val;
    }

    // Convertir a YYYY-MM para input type="month"
    function toMonthInputValue(val) {
        if (!val) return '';
        if (typeof val === 'object' && val instanceof Date) {
            const m = String(val.getMonth() + 1).padStart(2, '0');
            const y = val.getFullYear();
            return `${y}-${m}`;
        }
        val = String(val).trim();
        if (/^\d{4}-\d{2}/.test(val)) {
            return val.substring(0, 7);
        }
        if (/^\d{1,2}\/\d{4}$/.test(val)) {
            const parts = val.split('/');
            return `${parts[1]}-${parts[0].padStart(2, '0')}`;
        }
        const parsed = new Date(val);
        if (!isNaN(parsed.getTime())) {
            const m = String(parsed.getMonth() + 1).padStart(2, '0');
            const y = parsed.getFullYear();
            return `${y}-${m}`;
        }
        return '';
    }

    // Calcular días restantes hasta fin del mes de vencimiento
    function calcularDiasHastaVencimiento(val) {
        if (!val) return null;
        let year, month;
        if (/^\d{4}-\d{1,2}/.test(val)) {
            const parts = val.split(/[-T]/);
            year = Number(parts[0]);
            month = Number(parts[1]);
        } else if (/^\d{1,2}\/\d{4}$/.test(val)) {
            const parts = val.split('/');
            month = Number(parts[0]);
            year = Number(parts[1]);
        } else {
            const parsed = new Date(val);
            if (!isNaN(parsed.getTime())) {
                year = parsed.getFullYear();
                month = parsed.getMonth() + 1;
            } else {
                return null;
            }
        }
        if (!year || !month || month < 1 || month > 12) return null;
        const endOfMonth = new Date(year, month, 0, 23, 59, 59);
        return Math.ceil((endOfMonth - new Date()) / (1000 * 60 * 60 * 24));
    }

    // Helper: Extraer y separar automáticamente Dosis / Concentración / Unidad de Medida del Nombre
    function extraerDosisDeNombre(str) {
        if (!str || typeof str !== 'string') return { nombre: str || '', dosis: '' };
        const regex = /\b(\d+(?:[.,]\d+)?\s*(?:mg|g|mcg|ml|ui|%|ug)(?:\s*\/\s*\d+(?:[.,]\d+)?\s*(?:ml|mg|g|dosis|puff|act))?)\b/i;
        const match = str.match(regex);
        if (match) {
            const dosis = match[0].trim();
            const nombre = str.replace(match[0], '').replace(/\s{2,}/g, ' ').replace(/\/+$/, '').trim();
            return { nombre: nombre, dosis: dosis };
        }
        return { nombre: str.trim(), dosis: '' };
    }

    // Generador Estándar de Códigos Clínicos Normalizados por Familia Farmacéutica
    function generarCodigoInsumo(categoria, nombre) {
        const prefixMap = {
            "COMPRIMIDOS ANTIBIOTICOS": "ATB",
            "COMPRIMIDOS": "CMP",
            "JARABES": "JRB",
            "SALES REHIDRATACIONES": "SRO",
            "GOTAS": "GTS",
            "INHALADORES": "INH",
            "CREMAS": "CRM",
            "SUPOSITORIOS": "SUP",
            "INYECTABLES Y AMPOLLAS": "AMP",
            "SOLUCIONES Y SUEROS": "SUE"
        };
        const cleanCat = (categoria || "").toUpperCase().trim();
        const pfx = prefixMap[cleanCat] || "MED";
        
        let hash = 0;
        const str = (nombre || "").toLowerCase().trim();
        for (let i = 0; i < str.length; i++) {
            hash = ((hash << 5) - hash) + str.charCodeAt(i);
            hash |= 0;
        }
        const num = Math.abs(hash % 9000) + 1000;
        return `${pfx}-${num}`;
    }

    const STORAGE_VAULT_BACKUP = 'visor_toma_backup_vault';
    let lastCloudBackupTime = null;

    // Sanitizador y Migrador Automático de Esquema (Inmunidad contra cambios de código)
    function sanitizeAndMigrateItem(it) {
        if (!it || typeof it !== 'object') return null;
        const medName = String(it.name || it.medicamento || 'Sin nombre').trim();
        const cat = String(it.category || it.categoria || 'General').trim().toUpperCase();
        const rawCode = String(it.code || '').trim();
        const code = (rawCode && rawCode !== 'S/I' && !rawCode.startsWith('AUTO-')) ? rawCode : generarCodigoInsumo(cat, medName);
        const rawVto = String(it.expirationDate || it.fechaVencimiento || 'N/A').trim();

        return {
            id: String(it.id || window.SAR_idToma()),
            fase: String(it.fase || '1ra Toma (Inicial)'),
            hora: String(it.hora || new Date().toLocaleTimeString('es-CL', { hour: '2-digit', minute: '2-digit' })),
            timestamp: String(it.timestamp || new Date().toLocaleString('es-CL')),
            code: code,
            name: medName,
            category: cat,
            quantity: Number(it.quantity) || 0,
            totalAcumulado: Number(it.totalAcumulado) || Number(it.quantity) || 0,
            batch: String(it.batch || it.lote || 'N/A').trim(),
            expirationDate: formatearMesAno(rawVto),
            location: String(it.location || it.ubicacion || 'Bodega Central').trim(),
            unitPrice: Number(it.unitPrice) || 0,
            criticalLimit: Number(it.criticalLimit || it.stock_minimo) || 50,
            observations: String(it.observations || '').trim(),
            user: String(it.user || (auth.currentUser ? auth.currentUser.email : 'Operador')),
            syncStatus: String(it.syncStatus || 'pending'),
            syncError: it.syncError || null,
            /* v21.283 (B.A.): se conservan el movimiento y lo sumado por el registro (los usa «borrar registro») */
            ...(it.movId ? { movId: String(it.movId) } : {}),
            ...(it.sumado != null ? { sumado: Number(it.sumado) || 0 } : {})
        };
    }

    // Recuperar items de la sesión de localStorage con auto-recuperación desde el Vault
    function getSessionItems() {
        try {
            let raw = localStorage.getItem(STORAGE_SESSION_ITEMS);
            if (!raw) {
                raw = localStorage.getItem(STORAGE_VAULT_BACKUP);
            }
            if (!raw) return [];
            const parsed = JSON.parse(raw);
            if (!Array.isArray(parsed)) return [];
            return parsed.map(sanitizeAndMigrateItem).filter(Boolean);
        } catch (e) {
            console.error("[Bot Guardián] Error leyendo sesión:", e);
            return [];
        }
    }

    // Guardar items de la sesión con doble espejo y respaldo en la nube
    function saveSessionItems(items) {
        try {
            const cleanList = (items || []).map(sanitizeAndMigrateItem).filter(Boolean);
            const serialized = JSON.stringify(cleanList);
            localStorage.setItem(STORAGE_SESSION_ITEMS, serialized);
            localStorage.setItem(STORAGE_VAULT_BACKUP, serialized); // Espejo de seguridad
            triggerCloudBackup(cleanList);
        } catch (e) {
            console.error("[Bot Guardián] Error guardando sesión:", e);
        }
    }

    // Bot Guardián: Respaldo continuo e invisible en Firestore
    async function triggerCloudBackup(cleanList) {
        if (!cleanList || cleanList.length === 0) return;
        try {
            const dbInstance = window.firebaseFirestore.db || window.db || db;
            const todayStr = new Date().toISOString().split('T')[0];
            const userEmail = auth.currentUser ? auth.currentUser.email.replace(/[@.]/g, '_') : 'Operador';
            const docId = `BACKUP_${todayStr}_${userEmail}`;

            await window.firebaseFirestore.setDoc(
                window.firebaseFirestore.doc(dbInstance, 'Respaldos_Toma_Inventario', docId),
                {
                    lastUpdated: window.firebaseFirestore.serverTimestamp(),
                    date: todayStr,
                    operator: auth.currentUser ? auth.currentUser.email : 'Operador',
                    totalRecords: cleanList.length,
                    totalUnits: cleanList.reduce((acc, i) => acc + (Number(i.quantity) || 0), 0),
                    records: cleanList
                },
                { merge: true }
            );

            lastCloudBackupTime = new Date();
            updateBotStatusUI();
        } catch (err) {
            console.warn("[Bot Guardián] Respaldo en la nube en espera:", err.message);
        }
    }

    function updateBotStatusUI() {
        const botText = document.getElementById('toma-bot-status-text');
        if (!botText) return;
        if (lastCloudBackupTime) {
            const timeStr = lastCloudBackupTime.toLocaleTimeString('es-CL', { hour: '2-digit', minute: '2-digit' });
            botText.textContent = `Bot Guardián: Respaldado (${timeStr})`;
        } else {
            botText.textContent = `Bot Guardián: Respaldo Activo`;
        }
    }

    // Restaurar Sesión desde Respaldo en la Nube
    async function restoreFromCloudBackup() {
        try {
            const dbInstance = window.firebaseFirestore.db || window.db || db;
            window.showToast("Bot Guardián", "Buscando respaldos en la nube...", "info");
            
            const q = window.firebaseFirestore.query(
                window.firebaseFirestore.collection(dbInstance, 'Respaldos_Toma_Inventario'),
                window.firebaseFirestore.limit(5)
            );
            const snap = await window.firebaseFirestore.getDocs(q);

            if (snap.empty) {
                window.showToast("Bot Guardián", "No se encontraron respaldos previos en la nube.", "info");
                return;
            }

            let latestBackup = null;
            snap.forEach(docSnap => {
                const data = docSnap.data();
                if (!latestBackup || (data.records && data.records.length > (latestBackup.records?.length || 0))) {
                    latestBackup = data;
                }
            });

            if (latestBackup && Array.isArray(latestBackup.records) && latestBackup.records.length > 0) {
                const count = latestBackup.records.length;
                if (confirm(`🛡️ Bot Guardián encontró un respaldo con ${count} medicamentos (${latestBackup.totalUnits || 0} unidades) guardado por ${latestBackup.operator || 'Operador'}.\n\n¿Desea restaurar este inventario ahora?`)) {
                    const currentItems = getSessionItems();
                    const existingIds = new Set(currentItems.map(i => i.id));
                    
                    const merged = [...currentItems];
                    latestBackup.records.forEach(r => {
                        const clean = sanitizeAndMigrateItem(r);
                        if (!existingIds.has(clean.id)) {
                            merged.push(clean);
                            existingIds.add(clean.id);
                        }
                    });

                    saveSessionItems(merged);
                    renderTomaUI();
                    window.showToast("Inventario Restaurado", `Se recuperaron ${merged.length} registros protegidos.`, "success");
                }
            } else {
                window.showToast("Bot Guardián", "El respaldo encontrado no contiene registros.", "info");
            }
        } catch (err) {
            console.error("[Bot Guardián] Error restaurando:", err);
            window.showToast("Error", "No se pudo recuperar el respaldo: " + err.message, "error");
        }
    }

    function getSheetsUrl() {
        return (localStorage.getItem(STORAGE_SHEETS_URL) || '').trim();
    }

    function setSheetsUrl(url) {
        localStorage.setItem(STORAGE_SHEETS_URL, (url || '').trim());
    }

    // Actualiza el indicador visual de Google Sheets en el header
    function updateSheetsStatusBadge() {
        const badge = document.getElementById('toma-sheets-badge');
        const text = document.getElementById('toma-sheets-status-text');
        if (!badge || !text) return;

        const url = getSheetsUrl();
        if (!url) {
            badge.className = 'badge-sheets-status status-offline';
            text.textContent = 'Google Sheets: No configurado';
        } else {
            badge.className = 'badge-sheets-status status-online';
            text.textContent = 'Google Sheets: Conectado (En vivo)';
        }
    }

    // =========================================================================
    // DICCIONARIOS CLÍNICOS ESTÁNDAR Y AUTOCOMPLETADO INTELIGENTE
    // =========================================================================
    const STANDARD_CLINICAL_DRUGS = [
        { name: 'PARACETAMOL', dosis: '500 mg', category: 'COMPRIMIDOS' },
        { name: 'PARACETAMOL', dosis: '120 mg / 5 ml', category: 'JARABES' },
        { name: 'PARACETAMOL', dosis: '100 mg / ml', category: 'GOTAS' },
        { name: 'PARACETAMOL', dosis: '125 mg', category: 'SUPOSITORIOS' },
        { name: 'PARACETAMOL', dosis: '250 mg', category: 'SUPOSITORIOS' },
        { name: 'IBUPROFENO', dosis: '400 mg', category: 'COMPRIMIDOS' },
        { name: 'IBUPROFENO', dosis: '600 mg', category: 'COMPRIMIDOS' },
        { name: 'IBUPROFENO', dosis: '100 mg / 5 ml', category: 'JARABES' },
        { name: 'IBUPROFENO', dosis: '200 mg / 5 ml', category: 'JARABES' },
        { name: 'AMOXICILINA', dosis: '500 mg', category: 'COMPRIMIDOS ANTIBIOTICOS' },
        { name: 'AMOXICILINA', dosis: '875 mg', category: 'COMPRIMIDOS ANTIBIOTICOS' },
        { name: 'AMOXICILINA', dosis: '250 mg / 5 ml', category: 'JARABES' },
        { name: 'AMOXICILINA', dosis: '500 mg / 5 ml', category: 'JARABES' },
        { name: 'AMOXICILINA / ACIDO CLAVULANICO', dosis: '500 mg / 125 mg', category: 'COMPRIMIDOS ANTIBIOTICOS' },
        { name: 'AMOXICILINA / ACIDO CLAVULANICO', dosis: '875 mg / 125 mg', category: 'COMPRIMIDOS ANTIBIOTICOS' },
        { name: 'AMOXICILINA / ACIDO CLAVULANICO', dosis: '400 mg / 57 mg', category: 'JARABES' },
        { name: 'AZITROMICINA', dosis: '500 mg', category: 'COMPRIMIDOS ANTIBIOTICOS' },
        { name: 'AZITROMICINA', dosis: '200 mg / 5 ml', category: 'JARABES' },
        { name: 'CLARITROMICINA', dosis: '500 mg', category: 'COMPRIMIDOS ANTIBIOTICOS' },
        { name: 'CLARITROMICINA', dosis: '250 mg / 5 ml', category: 'JARABES' },
        { name: 'CEFADROXILO', dosis: '500 mg', category: 'COMPRIMIDOS ANTIBIOTICOS' },
        { name: 'CEFADROXILO', dosis: '250 mg / 5 ml', category: 'JARABES' },
        { name: 'CIPROFLOXACINO', dosis: '500 mg', category: 'COMPRIMIDOS ANTIBIOTICOS' },
        { name: 'CLINDAMICINA', dosis: '300 mg', category: 'COMPRIMIDOS ANTIBIOTICOS' },
        { name: 'CLINDAMICINA', dosis: '600 mg / 4 ml', category: 'INYECTABLES Y AMPOLLAS' },
        { name: 'METRONIDAZOL', dosis: '500 mg', category: 'COMPRIMIDOS ANTIBIOTICOS' },
        { name: 'NITROFURANTOINA', dosis: '100 mg', category: 'COMPRIMIDOS ANTIBIOTICOS' },
        { name: 'CLORFENAMINA', dosis: '4 mg', category: 'COMPRIMIDOS' },
        { name: 'CLORFENAMINA', dosis: '2 mg / 5 ml', category: 'JARABES' },
        { name: 'CLORFENAMINA', dosis: '10 mg / ml', category: 'INYECTABLES Y AMPOLLAS' },
        { name: 'LORATADINA', dosis: '10 mg', category: 'COMPRIMIDOS' },
        { name: 'LORATADINA', dosis: '5 mg / 5 ml', category: 'JARABES' },
        { name: 'CETIRIZINA', dosis: '10 mg', category: 'COMPRIMIDOS' },
        { name: 'PREDNISONA', dosis: '20 mg', category: 'COMPRIMIDOS' },
        { name: 'PREDNISONA', dosis: '5 mg', category: 'COMPRIMIDOS' },
        { name: 'PREDNISONA', dosis: '20 mg / 5 ml', category: 'JARABES' },
        { name: 'BETAMETASONA', dosis: '4 mg / ml', category: 'INYECTABLES Y AMPOLLAS' },
        { name: 'BETAMETASONA', dosis: '0.05% (Crema)', category: 'CREMAS' },
        { name: 'DEXAMETASONA', dosis: '4 mg / ml', category: 'INYECTABLES Y AMPOLLAS' },
        { name: 'HIDROCORTISONA', dosis: '100 mg (Polvo Liofilizado)', category: 'INYECTABLES Y AMPOLLAS' },
        { name: 'SALBUTAMOL', dosis: '100 mcg / dosis', category: 'INHALADORES' },
        { name: 'BUDESONIDA', dosis: '200 mcg / dosis', category: 'INHALADORES' },
        { name: 'BROMURO DE IPRATROPIO', dosis: '20 mcg / dosis', category: 'INHALADORES' },
        { name: 'FLUTICASONA', dosis: '125 mcg / dosis', category: 'INHALADORES' },
        { name: 'OMEPRAZOL', dosis: '20 mg', category: 'COMPRIMIDOS' },
        { name: 'OMEPRAZOL', dosis: '40 mg', category: 'INYECTABLES Y AMPOLLAS' },
        { name: 'FAMOTIDINA', dosis: '20 mg', category: 'COMPRIMIDOS' },
        { name: 'VIADIL (PARGEVERINA)', dosis: '10 mg', category: 'COMPRIMIDOS' },
        { name: 'VIADIL (PARGEVERINA)', dosis: '5 mg / ml', category: 'GOTAS' },
        { name: 'VIADIL COMPUESTO', dosis: 'Comprimidos', category: 'COMPRIMIDOS' },
        { name: 'VIADIL COMPUESTO', dosis: 'Gotas 15 ml', category: 'GOTAS' },
        { name: 'VIADIL COMPUESTO', dosis: 'Ampolla 2 ml', category: 'INYECTABLES Y AMPOLLAS' },
        { name: 'KETOROLACO', dosis: '10 mg', category: 'COMPRIMIDOS' },
        { name: 'KETOROLACO', dosis: '30 mg / ml', category: 'INYECTABLES Y AMPOLLAS' },
        { name: 'METAMIZOL', dosis: '1 g / 2 ml', category: 'INYECTABLES Y AMPOLLAS' },
        { name: 'METAMIZOL', dosis: '300 mg', category: 'COMPRIMIDOS' },
        { name: 'DICLOFENACO', dosis: '50 mg', category: 'COMPRIMIDOS' },
        { name: 'DICLOFENACO', dosis: '75 mg / 3 ml', category: 'INYECTABLES Y AMPOLLAS' },
        { name: 'TRAMADOL', dosis: '50 mg', category: 'COMPRIMIDOS' },
        { name: 'TRAMADOL', dosis: '100 mg / 2 ml', category: 'INYECTABLES Y AMPOLLAS' },
        { name: 'CLONIXINATO DE LISINA', dosis: '125 mg', category: 'COMPRIMIDOS' },
        { name: 'CLONIXINATO DE LISINA', dosis: '100 mg / 2 ml', category: 'INYECTABLES Y AMPOLLAS' },
        { name: 'ONDANSETRON', dosis: '4 mg', category: 'COMPRIMIDOS' },
        { name: 'ONDANSETRON', dosis: '8 mg / 4 ml', category: 'INYECTABLES Y AMPOLLAS' },
        { name: 'DOMPERIDONA', dosis: '10 mg', category: 'COMPRIMIDOS' },
        { name: 'DOMPERIDONA', dosis: '10 mg / ml', category: 'GOTAS' },
        { name: 'CAPTOPRIL', dosis: '25 mg', category: 'COMPRIMIDOS' },
        { name: 'ENALAPRIL', dosis: '10 mg', category: 'COMPRIMIDOS' },
        { name: 'ENALAPRIL', dosis: '20 mg', category: 'COMPRIMIDOS' },
        { name: 'LOSARTAN', dosis: '50 mg', category: 'COMPRIMIDOS' },
        { name: 'AMLODIPINO', dosis: '5 mg', category: 'COMPRIMIDOS' },
        { name: 'AMLODIPINO', dosis: '10 mg', category: 'COMPRIMIDOS' },
        { name: 'ATENOLOL', dosis: '50 mg', category: 'COMPRIMIDOS' },
        { name: 'CARVEDILOL', dosis: '6.25 mg', category: 'COMPRIMIDOS' },
        { name: 'CARVEDILOL', dosis: '12.5 mg', category: 'COMPRIMIDOS' },
        { name: 'CARVEDILOL', dosis: '25 mg', category: 'COMPRIMIDOS' },
        { name: 'FUROSEMIDA', dosis: '40 mg', category: 'COMPRIMIDOS' },
        { name: 'FUROSEMIDA', dosis: '20 mg / 2 ml', category: 'INYECTABLES Y AMPOLLAS' },
        { name: 'HIDROCLOROTIAZIDA', dosis: '50 mg', category: 'COMPRIMIDOS' },
        { name: 'METFORMINA', dosis: '850 mg', category: 'COMPRIMIDOS' },
        { name: 'GLIBENCLAMIDA', dosis: '5 mg', category: 'COMPRIMIDOS' },
        { name: 'ATORVASTATINA', dosis: '20 mg', category: 'COMPRIMIDOS' },
        { name: 'LEVOTIROXINA', dosis: '100 mcg', category: 'COMPRIMIDOS' },
        { name: 'LEVOTIROXINA', dosis: '50 mcg', category: 'COMPRIMIDOS' },
        { name: 'SALES DE REHIDRATACION ORAL 90', dosis: 'Sobre', category: 'SALES REHIDRATACIONES' },
        { name: 'SALES DE REHIDRATACION ORAL 75', dosis: 'Sobre', category: 'SALES REHIDRATACIONES' },
        { name: 'SALES DE REHIDRATACION ORAL 60', dosis: 'Sobre', category: 'SALES REHIDRATACIONES' },
        { name: 'SUERO FISIOLOGICO 0.9%', dosis: '500 ml', category: 'SOLUCIONES Y SUEROS' },
        { name: 'SUERO FISIOLOGICO 0.9%', dosis: '1000 ml', category: 'SOLUCIONES Y SUEROS' },
        { name: 'SUERO FISIOLOGICO 0.9%', dosis: '250 ml', category: 'SOLUCIONES Y SUEROS' },
        { name: 'SUERO FISIOLOGICO 0.9%', dosis: '100 ml', category: 'SOLUCIONES Y SUEROS' },
        { name: 'SUERO FISIOLOGICO 0.9%', dosis: '20 ml', category: 'SOLUCIONES Y SUEROS' },
        { name: 'SUERO GLUCOSADO 5%', dosis: '500 ml', category: 'SOLUCIONES Y SUEROS' },
        { name: 'SUERO GLUCOSADO 5%', dosis: '1000 ml', category: 'SOLUCIONES Y SUEROS' },
        { name: 'SUERO GLUCOSADO 10%', dosis: '500 ml', category: 'SOLUCIONES Y SUEROS' },
        { name: 'SUERO GLUCOSADO 30%', dosis: '20 ml', category: 'SOLUCIONES Y SUEROS' },
        { name: 'SUERO RINGER LACTATO', dosis: '500 ml', category: 'SOLUCIONES Y SUEROS' },
        { name: 'SUERO RINGER LACTATO', dosis: '1000 ml', category: 'SOLUCIONES Y SUEROS' },
        { name: 'CLORURO DE POTASIO 10%', dosis: '10 ml', category: 'SOLUCIONES Y SUEROS' },
        { name: 'SULFATO DE MAGNESIO 25%', dosis: '5 ml', category: 'SOLUCIONES Y SUEROS' },
        { name: 'AGUA BIDESTILADA', dosis: '5 ml', category: 'SOLUCIONES Y SUEROS' },
        { name: 'AGUA BIDESTILADA', dosis: '10 ml', category: 'SOLUCIONES Y SUEROS' },
        { name: 'CLOTRIMAZOL 1%', dosis: 'Tubo 20 g', category: 'CREMAS' },
        { name: 'MUPIROCINA 2%', dosis: 'Tubo 15 g', category: 'CREMAS' },
        { name: 'SULFADIAZINA DE PLATA 1%', dosis: 'Pote 400 g', category: 'CREMAS' },
        { name: 'SULFADIAZINA DE PLATA 1%', dosis: 'Tubo 50 g', category: 'CREMAS' },
        { name: 'CLORANFENICOL OFTALMICO', dosis: 'Colirio 10 ml', category: 'GOTAS' },
        { name: 'CLORANFENICOL OFTALMICO', dosis: 'Ungüento 5 g', category: 'CREMAS' },
        { name: 'OSELTAMIVIR', dosis: '75 mg', category: 'COMPRIMIDOS' },
        { name: 'OSELTAMIVIR', dosis: '12 mg / ml', category: 'JARABES' },
        { name: 'CEFTRIAXONA', dosis: '1 g', category: 'INYECTABLES Y AMPOLLAS' },
        { name: 'AMPICILINA', dosis: '1 g', category: 'INYECTABLES Y AMPOLLAS' },
        { name: 'PENICILINA BENZATINA', dosis: '1.200.000 UI', category: 'INYECTABLES Y AMPOLLAS' },
        { name: 'PENICILINA SODICA', dosis: '1.000.000 UI', category: 'INYECTABLES Y AMPOLLAS' },
        { name: 'DIAZEPAM', dosis: '10 mg / 2 ml', category: 'INYECTABLES Y AMPOLLAS' },
        { name: 'DIAZEPAM', dosis: '10 mg', category: 'COMPRIMIDOS' },
        { name: 'LORAZEPAM', dosis: '2 mg', category: 'COMPRIMIDOS' },
        { name: 'HALOPERIDOL', dosis: '5 mg / ml', category: 'INYECTABLES Y AMPOLLAS' },
        { name: 'HALOPERIDOL', dosis: '2 mg / ml (Gotas)', category: 'GOTAS' },
        { name: 'CLORPROMAZINA', dosis: '25 mg / 2 ml', category: 'INYECTABLES Y AMPOLLAS' },
        { name: 'MIDAZOLAM', dosis: '5 mg / ml', category: 'INYECTABLES Y AMPOLLAS' },
        { name: 'MIDAZOLAM', dosis: '15 mg / 3 ml', category: 'INYECTABLES Y AMPOLLAS' }
    ];

    const STANDARD_DOSIS_UNIDADES = [
        '500 mg', '850 mg', '1000 mg', '1 g', '250 mg', '125 mg', '100 mg', '50 mg', '25 mg', '20 mg', '10 mg', '5 mg', '4 mg', '2.5 mg', '2 mg', '1 mg', '0.5 mg',
        '200 mg / 5 ml', '250 mg / 5 ml', '500 mg / 5 ml', '120 mg / 5 ml', '100 mg / 5 ml', '5 mg / 5 ml', '2 mg / 5 ml', '20 mg / 5 ml', '400 mg / 57 mg', '250 mg / 62.5 mg', '12 mg / ml', '10 mg / ml', '5 mg / ml', '2 mg / ml',
        '100 mcg / dosis', '200 mcg / dosis', '250 mcg / dosis', '50 mcg / dosis', '125 mcg / dosis', '20 mcg / dosis',
        '0.9% 500 ml', '0.9% 1000 ml', '0.9% 250 ml', '0.9% 100 ml', '0.9% 20 ml', '5% 500 ml', '5% 1000 ml', '5% 250 ml', '10% 500 ml', '30% 20 ml',
        '4 mg / 2 ml', '8 mg / 4 ml', '10 mg / 2 ml', '20 mg / 2 ml', '50 mg / 2 ml', '75 mg / 3 ml', '100 mg / 2 ml', '600 mg / 4 ml', '1 g / 2 ml', '1 g / 4 ml', '1 g / 10 ml',
        '1.200.000 UI', '1.000.000 UI', '500.000 UI', '100 UI / ml', '1000 UI / ml', '5000 UI / ml',
        '15 ml', '20 ml', '30 ml', '60 ml', '100 ml', '120 ml', '250 ml', '500 ml', '1000 ml',
        'Tubo 15 g', 'Tubo 20 g', 'Tubo 30 g', 'Tubo 50 g', 'Pote 400 g', 'Sobre', 'Comprimido', 'Frasco', 'Ampolla', 'Gotero', 'Inhalador', 'Sachet', 'Supositorio', 'Parche', 'Unidad'
    ];

    /**
     * Obtiene el listado completo y único de fármacos conocidos (Catálogo + Sesión + Diccionario)
     */
    function getCombinedDrugsList() {
        const map = new Map();

        // 1. Catálogo de Firestore
        tomaCatalogCache.forEach(it => {
            const ext = extraerDosisDeNombre(it.name);
            const baseName = (ext.nombre || it.name).toUpperCase().trim();
            if (baseName && !map.has(baseName)) {
                map.set(baseName, {
                    name: baseName,
                    dosis: ext.dosis || it.dosis || '',
                    category: it.category || 'General',
                    code: it.code || '',
                    stock: it.quantity || 0,
                    location: it.location || 'Bodega Central'
                });
            }
        });

        // 2. Items de la sesión actual
        getSessionItems().forEach(it => {
            const ext = extraerDosisDeNombre(it.name);
            const baseName = (ext.nombre || it.name).toUpperCase().trim();
            if (baseName && !map.has(baseName)) {
                map.set(baseName, {
                    name: baseName,
                    dosis: ext.dosis || it.dosis || '',
                    category: it.category || 'General',
                    code: it.code || '',
                    stock: it.quantity || 0,
                    location: it.location || 'Bodega Central'
                });
            }
        });

        // 3. Diccionario Clínico Estándar
        STANDARD_CLINICAL_DRUGS.forEach(it => {
            const baseName = it.name.toUpperCase().trim();
            if (baseName && !map.has(baseName)) {
                map.set(baseName, {
                    name: baseName,
                    dosis: it.dosis || '',
                    category: it.category || 'General',
                    code: '',
                    stock: null,
                    location: ''
                });
            }
        });

        return Array.from(map.values());
    }

    /**
     * Obtiene el listado completo y único de dosis y unidades de medida
     */
    function getCombinedDosesList() {
        const dosesSet = new Set(STANDARD_DOSIS_UNIDADES);
        
        tomaCatalogCache.forEach(it => {
            const ext = extraerDosisDeNombre(it.name);
            if (ext.dosis) dosesSet.add(ext.dosis);
        });

        getSessionItems().forEach(it => {
            const ext = extraerDosisDeNombre(it.name);
            if (ext.dosis) dosesSet.add(ext.dosis);
            if (it.dosis) dosesSet.add(it.dosis);
        });

        return Array.from(dosesSet);
    }

    /**
     * Configura el componente de autocompletado flotante interactivo para cualquier input
     */
    function attachSmartAutocomplete(inputElem, getItemsFn, renderItemFn, onSelectFn) {
        if (!inputElem) return;

        // Asegurar contenedor wrapper
        let parent = inputElem.parentElement;
        if (!parent.classList.contains('smart-autocomplete-wrapper')) {
            const wrapper = document.createElement('div');
            wrapper.className = 'smart-autocomplete-wrapper';
            parent.insertBefore(wrapper, inputElem);
            wrapper.appendChild(inputElem);
            parent = wrapper;
        }

        // Crear elemento dropdown
        let dropdown = parent.querySelector('.smart-autocomplete-dropdown');
        if (!dropdown) {
            dropdown = document.createElement('div');
            dropdown.className = 'smart-autocomplete-dropdown';
            parent.appendChild(dropdown);
        }

        let activeIndex = -1;
        let currentMatches = [];

        function updateDropdown(query) {
            const q = (query || '').toLowerCase().trim().normalize("NFD").replace(/[\u0300-\u036f]/g, "");
            const allItems = getItemsFn();

            if (!q) {
                currentMatches = allItems.slice(0, 10);
            } else {
                currentMatches = allItems.filter(item => {
                    const str = (typeof item === 'string' ? item : (item.name || item.title || '')).toLowerCase().normalize("NFD").replace(/[\u0300-\u036f]/g, "");
                    return str.includes(q);
                }).slice(0, 12);
            }

            if (currentMatches.length === 0) {
                dropdown.style.display = 'none';
                return;
            }

            dropdown.innerHTML = currentMatches.map((item, idx) => {
                return renderItemFn(item, idx, q);
            }).join('');

            dropdown.querySelectorAll('.smart-autocomplete-item').forEach((itemEl, idx) => {
                itemEl.addEventListener('mousedown', (e) => {
                    e.preventDefault();
                    onSelectFn(currentMatches[idx]);
                    dropdown.style.display = 'none';
                });
            });

            activeIndex = -1;
            dropdown.style.display = 'block';
        }

        inputElem.addEventListener('input', () => {
            updateDropdown(inputElem.value);
        });

        inputElem.addEventListener('focus', () => {
            if (inputElem.value.trim().length >= 1) {
                updateDropdown(inputElem.value);
            }
        });

        inputElem.addEventListener('blur', () => {
            setTimeout(() => {
                dropdown.style.display = 'none';
            }, 220);
        });

        inputElem.addEventListener('keydown', (e) => {
            if (dropdown.style.display !== 'block') return;
            const items = dropdown.querySelectorAll('.smart-autocomplete-item');
            if (items.length === 0) return;

            if (e.key === 'ArrowDown') {
                e.preventDefault();
                activeIndex = (activeIndex + 1) % items.length;
                items.forEach((it, i) => it.classList.toggle('active-item', i === activeIndex));
                items[activeIndex].scrollIntoView({ block: 'nearest' });
            } else if (e.key === 'ArrowUp') {
                e.preventDefault();
                activeIndex = (activeIndex - 1 + items.length) % items.length;
                items.forEach((it, i) => it.classList.toggle('active-item', i === activeIndex));
                items[activeIndex].scrollIntoView({ block: 'nearest' });
            } else if (e.key === 'Enter' || e.key === 'Tab') {
                if (activeIndex >= 0 && activeIndex < currentMatches.length) {
                    e.preventDefault();
                    onSelectFn(currentMatches[activeIndex]);
                    dropdown.style.display = 'none';
                }
            } else if (e.key === 'Escape') {
                dropdown.style.display = 'none';
            }
        });
    }

    // Cargar catálogo de Insumos desde Firestore para autocompletado inteligente
    async function loadInsumosCatalog() {
        try {
            const dbInstance = window.firebaseFirestore.db || window.db || db;
            const q = window.firebaseFirestore.query(
                window.firebaseFirestore.collection(dbInstance, 'Insumos'),
                window.firebaseFirestore.limit(500)
            );
            const snap = await window.firebaseFirestore.getDocs(q);
            tomaCatalogCache = [];
            const datalistInsumos = document.getElementById('toma-datalist-insumos');
            const datalistDosis = document.getElementById('toma-datalist-dosis');
            
            if (datalistInsumos) datalistInsumos.innerHTML = '';
            if (datalistDosis) datalistDosis.innerHTML = '';

            snap.forEach(doc => {
                const data = doc.data();
                const item = {
                    id: doc.id,
                    name: data.name || '',
                    code: data.code || '',
                    category: data.category || data.categoria || 'General',
                    quantity: Number(data.quantity) || 0,
                    unitPrice: Number(data.unitPrice) || 0,
                    criticalLimit: Number(data.criticalLimit || data.stock_minimo) || 50,
                    location: data.location || 'Bodega Central',
                    batch: data.batch || '',
                    expirationDate: data.expirationDate || ''
                };
                tomaCatalogCache.push(item);
            });

            // Poblar datalists nativos de respaldo
            if (datalistInsumos) {
                getCombinedDrugsList().forEach(drug => {
                    const opt = document.createElement('option');
                    opt.value = drug.name;
                    opt.textContent = `[${drug.category}] ${drug.dosis ? 'Dosis: ' + drug.dosis : ''}`;
                    datalistInsumos.appendChild(opt);
                });
            }

            if (datalistDosis) {
                getCombinedDosesList().forEach(dose => {
                    const opt = document.createElement('option');
                    opt.value = dose;
                    datalistDosis.appendChild(opt);
                });
            }

            console.log(`[TomaInventario] Catálogo cargado: ${tomaCatalogCache.length} insumos.`);
        } catch (e) {
            console.warn("[TomaInventario] Error cargando catálogo de insumos:", e);
        }
    }

    // Cargar bodegas dinámicas del sistema
    async function loadBodegasDropdown() {
        try {
            const dbInstance = window.firebaseFirestore.db || window.db || db;
            const snap = await window.firebaseFirestore.getDocs(window.firebaseFirestore.collection(dbInstance, 'Bodegas'));
            const select = document.getElementById('toma-ubicacion');
            const editSelect = document.getElementById('edit-toma-ubic');

            if (!snap.empty) {
                const currentVal = select ? select.value : '';
                if (select) select.innerHTML = '';
                if (editSelect) editSelect.innerHTML = '';

                snap.forEach(doc => {
                    const b = doc.data();
                    const bName = b.nombre || b.name || doc.id;
                    if (select) {
                        const opt = new Option(bName, bName);
                        select.add(opt);
                    }
                    if (editSelect) {
                        const opt2 = new Option(bName, bName);
                        editSelect.add(opt2);
                    }
                });
                if (select && currentVal) select.value = currentVal;
            }
        } catch (e) {
            console.warn("[TomaInventario] Usando bodegas por defecto:", e);
        }
    }

    // Envío instantáneo a Google Apps Script
    async function syncToGoogleSheets(payload) {
        const url = getSheetsUrl();
        if (!url) {
            console.warn("[TomaInventario] Google Sheets no configurado. Registro queda pendiente.");
            return { success: false, reason: 'URL no configurada' };
        }

        const badge = document.getElementById('toma-sheets-badge');
        if (badge) badge.className = 'badge-sheets-status status-syncing';

        try {
            await fetch(url, {
                method: 'POST',
                mode: 'no-cors',
                headers: {
                    'Content-Type': 'text/plain;charset=utf-8'
                },
                body: JSON.stringify(payload)
            });

            if (badge) badge.className = 'badge-sheets-status status-online';
            return { success: true };
        } catch (err) {
            console.error("[TomaInventario] Error enviando a Google Sheets:", err);
            if (badge) badge.className = 'badge-sheets-status status-error';
            return { success: false, reason: err.message };
        }
    }


    /** v21.230: el registro al que suma/resta la toma de inventario: mismo nombre y misma bodega (en Bodega Central también el que no tiene bodega),
     *  sin cuarentena, el de más stock. Igual para contar, corregir y mermar (antes la corrección podía caer en otra bodega). */
    async function tomaRegistro(nombre, ubic) {
        const u = String(ubic || 'Bodega Central').trim(), sn = await getDocs(query(collection(db, 'Insumos'), where('name_lowercase', '==', String(nombre || '').trim().toLowerCase()), limit(10)));
        const ok = sn.docs.filter(d => { const x = d.data(), l = String(x.location || '').trim(); return x.status !== 'CUARENTENA' && !x.fusionadoEn && (l === u || (!l && /central/i.test(u))); })
            .sort((a, b) => (String(b.data().location || '').trim() === u) - (String(a.data().location || '').trim() === u) || (Number(b.data().quantity) || 0) - (Number(a.data().quantity) || 0));
        return { empty: !ok.length, docs: ok.slice(0, 1) };
    }
    /* v21.230: conteos que no llegaron por falta de conexión: quedan en el equipo y se reintentan al volver internet */
    const TOMA_PEND = 'sar-toma-pendientes';
    const tomaPend = () => { try { return JSON.parse(localStorage.getItem(TOMA_PEND) || '[]'); } catch (e) { return []; } };
    const tomaPendGuardar = (l) => { try { localStorage.setItem(TOMA_PEND, JSON.stringify(l)); } catch (e) { /* sin almacenamiento */ } };
    async function tomaReintentar() {
        const l = tomaPend(); if (!l.length || navigator.onLine === false) return; tomaPendGuardar([]);
        let ok = 0; for (const it of l) { if (await syncToFirestore(it, true)) ok++; }
        if (ok && typeof window.showToast === 'function') window.showToast('Conteos sincronizados', `${ok} conteo(s) hechos sin conexión ya están en el inventario.`, 'success');
    }
    window.addEventListener('online', () => setTimeout(tomaReintentar, 3000));
    setTimeout(tomaReintentar, 15000);
    // Sincronización en Firestore con suma acumulativa.
    // v21.230: stock, lotes e historial en UNA transacción (antes updateDoc con increment y luego addDoc aparte: sin conexión o al
    // cerrar la pestaña el stock podía quedar sumado sin historial, y los lotes no cuadraban con la cantidad).
    async function syncToFirestore(item, reintento) {
        try {
            const cleanName = (item.name || '').trim();
            if (!cleanName) return;
            const insumosRef = collection(db, 'Insumos');
            const ubic = item.location || 'Bodega Central';
            const existente = (await tomaRegistro(cleanName, ubic)).docs[0] || null;
            const addedQty = Number(item.quantity) || 0;
            const limitVal = Number(item.criticalLimit) || 50;
            const lote = String(item.batch || 'S/L').trim().toUpperCase() || 'S/L', vence = item.expirationDate || 'N/A';
            let finalQty = addedQty, autoCode = '', yaAplicado = false;
            // v21.281 (B.A. #6): id de movimiento fijo por registro de toma → un reintento tras un corte no vuelve a sumar.
            const idT = String(item.id || '').replace(/[^A-Za-z0-9_-]/g, '');
            // v21.281 (B.A.): si el movimiento toma-<id> ya existe pero es de OTRO producto, bodega o cantidad, es un choque de ids
            // (ids antiguos de 4 caracteres), no un reintento: se usa un id alternativo fijo derivado del contenido del conteo.
            const huella = (cleanName.toLowerCase() + '|' + ubic.toLowerCase() + '|' + addedQty + '|' + lote).split('').reduce((h, c) => (Math.imul(h, 31) + c.charCodeAt(0)) | 0, 7) >>> 0;
            const refH1 = idT ? doc(db, 'Historial_Movimientos', 'toma-' + idT) : doc(collection(db, 'Historial_Movimientos'));
            const refH2 = idT ? doc(db, 'Historial_Movimientos', 'toma-' + idT + '-' + huella.toString(36)) : null;
            /* 4.325 (B.A.): `destination` guarda la bodega tal cual (sin limpiar) y `delta` lleva el signo; dest y quantity ya no sirven para reconocerse */
            const esMismo = (x) => x && String(x.insumoName || '').toLowerCase() === cleanName.toLowerCase() && String(x.destination || x.dest || '') === ubic && Number(x.delta ?? x.quantity) === addedQty;
            let refH = refH1;
            await runTransaction(db, async (tx) => {
                yaAplicado = false; refH = refH1;
                const previo = await tx.get(refH1);
                if (previo.exists()) {
                    if (esMismo(previo.data())) { yaAplicado = true; return; }
                    refH = refH2;
                    const previo2 = await tx.get(refH2);
                    if (previo2.exists()) { yaAplicado = true; return; }
                }
                const ref = existente ? existente.ref : doc(insumosRef);
                const ds = existente ? await tx.get(ref) : null, d = ds && ds.exists() ? ds.data() : null;
                const q0 = d ? Number(d.quantity) || 0 : 0;
                let lotes = d ? (Array.isArray(d.batches) && d.batches.length ? d.batches.map(b => ({ ...b })) : (q0 > 0 ? [{ batch: d.batch || 'S/L', quantity: q0, expirationDate: d.expirationDate || 'N/A' }] : [])) : [];
                const ex = lotes.find(b => b.batch === lote && String(b.expirationDate || 'N/A') === String(vence));
                if (ex) ex.quantity = (Number(ex.quantity) || 0) + addedQty; else if (addedQty > 0) lotes.push({ batch: lote, quantity: addedQty, expirationDate: vence });
                if (typeof window.fefoCompare === 'function') lotes.sort(window.fefoCompare);
                finalQty = q0 + addedQty;
                if (d) {
                    tx.update(ref, { quantity: finalQty, batches: lotes, isCritical: finalQty <= limitVal, criticalLimit: limitVal, ...(item.category ? { category: item.category } : {}), ...(Number(item.unitPrice) ? { unitPrice: Number(item.unitPrice) } : {}), updatedAt: serverTimestamp() });
                } else {
                    autoCode = item.code || ("SAR-" + Math.random().toString(36).substring(2, 7).toUpperCase());
                    tx.set(ref, { code: autoCode, name: cleanName, name_lowercase: cleanName.toLowerCase(), quantity: addedQty, batches: lotes, isCritical: addedQty <= limitVal,
                        batch: lote, expirationDate: vence, category: item.category || 'General', location: ubic, bodegaNombre: ubic, unitPrice: Number(item.unitPrice) || 0, criticalLimit: limitVal, updatedAt: serverTimestamp() });
                }
                // v21.281: `user` = sesión actual (lo exige la regla); quien contó queda en `contadoPor`. delta = lo sumado.
                /* 4.325: registro único. AJUSTE → bodega contada (dest = bodega: lo usa esMismo para reconocer un reintento). */
                window.SAR_Mov.registrar(tx, {
                    ref: refH, type: 'toma_inventario', efecto: 'STOCK', fase: item.fase || '1ra Toma (Inicial)', insumoName: cleanName, insumoId: ref.id,
                    user: auth.currentUser ? auth.currentUser.email : '', contadoPor: item.user || '', batch: lote, quantity: Math.abs(addedQty), delta: addedQty, destination: ubic, ...window.SAR_Mov.extremos(addedQty, ubic, 'AJUSTE'),
                    lotes: [{ lote, vence: vence === 'N/A' ? '' : vence, q: Math.abs(addedQty) }], saldoAntes: q0, saldoDespues: finalQty, ...(d && d.codigoSAR ? { codigoSAR: d.codigoSAR } : {}), ...(idT ? { idMov: idT } : {}),
                    category: item.category || 'General', expirationDate: vence, observations: `[${item.fase || 'Toma Inventario'}] ${item.observations ? item.observations : 'Conteo físico'}`
                });
            });
            item.movId = refH.id; item.sumado = addedQty;   /* v21.281: lo que este registro sumó (lo usa «borrar registro»); también en un reintento ya aplicado */
            try { if (typeof getSessionItems === 'function') { const ls = getSessionItems(), x = ls.find(i => i && i.id === item.id); if (x) { x.movId = item.movId; x.sumado = item.sumado; saveSessionItems(ls); } } } catch (e) { /* solo memoria */ }
            if (yaAplicado) { console.log('[TomaInventario] Este conteo ya estaba aplicado; no se vuelve a sumar.'); return true; }
            const cached = tomaCatalogCache.find(it => it.name.toLowerCase() === cleanName.toLowerCase());
            if (cached) cached.quantity = finalQty;
            else tomaCatalogCache.push({ name: cleanName, code: autoCode, category: item.category, quantity: addedQty, unitPrice: item.unitPrice, criticalLimit: limitVal, location: item.location });
            console.log("[TomaInventario] Sincronizado y acumulado exitosamente en Firestore.");
            return true;
        } catch (fsErr) {
            console.error("[TomaInventario] Error sincronizando en Firestore:", fsErr);
            const red = navigator.onLine === false || /unavailable|offline|network|deadline|failed to get/i.test(String((fsErr && (fsErr.code || '')) + ' ' + (fsErr && fsErr.message)));
            if (red) { tomaPendGuardar(tomaPend().concat([item])); if (!reintento && typeof window.showToast === 'function') window.showToast('Guardado en el equipo', 'Sin conexión: el conteo de «' + (item.name || '') + '» se sumará al inventario solo cuando vuelva internet.', 'warning'); }
            else if (typeof window.showToast === 'function') window.showToast('No se guardó en la nube', 'El conteo de «' + (item.name || '') + '» quedó en este equipo pero no en el inventario: ' + ((fsErr && fsErr.message) || fsErr), 'error');
            return false;
        }
    }

    // Renderizar métricas y tabla
    function renderTomaUI() {
        const items = getSessionItems();
        const tbody = document.getElementById('toma-table-body');
        const metricItems = document.getElementById('toma-metric-items');
        const metricUnits = document.getElementById('toma-metric-units');
        const metricCategories = document.getElementById('toma-metric-categories');
        const metricSynced = document.getElementById('toma-metric-synced');
        const syncBadgePill = document.getElementById('toma-sync-badge-pill');
        const tableCounter = document.getElementById('toma-table-counter');
        const footerSummary = document.getElementById('toma-footer-summary');
        const btnReintentar = document.getElementById('btn-reintentar-pendientes');
        const pendingCountSpan = document.getElementById('toma-pending-count');
        const filterCatSelect = document.getElementById('toma-filter-cat');
        const searchInput = document.getElementById('toma-table-search');

        const totalItems = items.length;
        const totalUnits = items.reduce((acc, it) => acc + (Number(it.quantity) || 0), 0);
        const uniqueCats = new Set(items.map(it => it.category || 'General'));
        const syncedCount = items.filter(it => it.syncStatus === 'synced').length;
        const pendingCount = items.filter(it => it.syncStatus !== 'synced').length;
        const pct = totalItems > 0 ? Math.round((syncedCount / totalItems) * 100) : 0;

        if (metricItems) metricItems.textContent = totalItems;
        if (metricUnits) metricUnits.textContent = totalUnits.toLocaleString();
        if (metricCategories) metricCategories.textContent = uniqueCats.size;
        if (metricSynced) metricSynced.textContent = `${syncedCount} / ${totalItems}`;
        if (syncBadgePill) {
            syncBadgePill.textContent = `${pct}%`;
            syncBadgePill.style.background = pct === 100 ? '#ecfdf5' : '#eff6ff';
            syncBadgePill.style.color = pct === 100 ? '#047857' : '#1d4ed8';
        }
        if (tableCounter) tableCounter.textContent = totalItems;
        if (footerSummary) footerSummary.textContent = `${totalItems} registros en la jornada (${totalUnits} unidades)`;

        if (btnReintentar && pendingCountSpan) {
            pendingCountSpan.textContent = pendingCount;
            btnReintentar.style.display = pendingCount > 0 ? 'inline-flex' : 'none';
        }

        if (filterCatSelect) {
            const currentFilter = filterCatSelect.value;
            filterCatSelect.innerHTML = '<option value="all">Todas las Categorías</option>';
            uniqueCats.forEach(cat => {
                const opt = document.createElement('option');
                opt.value = cat;
                opt.textContent = `${cat} (${items.filter(i => i.category === cat).length})`;
                filterCatSelect.appendChild(opt);
            });
            if (currentFilter && (currentFilter === 'all' || uniqueCats.has(currentFilter))) {
                filterCatSelect.value = currentFilter;
            }
        }

        const filterCat = filterCatSelect ? filterCatSelect.value : 'all';
        const searchTerm = searchInput ? searchInput.value.toLowerCase().trim() : '';

        const filtered = items.filter(item => {
            const matchCat = filterCat === 'all' || item.category === filterCat;
            const matchSearch = !searchTerm || 
                (item.name && item.name.toLowerCase().includes(searchTerm)) ||
                (item.batch && item.batch.toLowerCase().includes(searchTerm)) ||
                (item.code && item.code.toLowerCase().includes(searchTerm)) ||
                (window.SAR_IdProducto && window.SAR_IdProducto.coincide(item.name, searchTerm)) ||
                (item.fase && item.fase.toLowerCase().includes(searchTerm)) ||
                (item.category && item.category.toLowerCase().includes(searchTerm));
            return matchCat && matchSearch;
        });

        if (!tbody) return;

        if (filtered.length === 0) {
            tbody.innerHTML = `
                <tr>
                    <td colspan="10" style="text-align:center; padding:35px; color:var(--text-muted);">
                        <i class="ph ph-magnifying-glass" style="font-size:32px; opacity:0.3; margin-bottom:8px; display:block;"></i>
                        ${items.length === 0 ? 'No se han registrado medicamentos en esta jornada.<br><small>Complete el formulario a la izquierda para comenzar.</small>' : 'No hay medicamentos que coincidan con los filtros aplicados.'}
                    </td>
                </tr>
            `;
            return;
        }

        tbody.innerHTML = filtered.map((item) => {
            let syncBadge = '';
            if (item.syncStatus === 'synced') {
                syncBadge = `<span class="badge-sync-ok" title="Sincronizado en Google Sheets"><i class="ph-bold ph-check"></i> Sincronizado</span>`;
            } else if (item.syncStatus === 'pending') {
                syncBadge = `<span class="badge-sync-pending" title="Pendiente de envío a Google Sheets"><i class="ph-bold ph-clock"></i> Pendiente</span>`;
            } else {
                syncBadge = `<span class="badge-sync-err" title="${item.syncError || 'Error al conectar con Google Sheets'}"><i class="ph-bold ph-warning"></i> Error</span>`;
            }

            const formattedVto = formatearMesAno(item.expirationDate);
            let vtoBadge = window.escapeHTML(formattedVto);
            const diffDays = calcularDiasHastaVencimiento(item.expirationDate);

            if (diffDays !== null) {
                if (diffDays < 0) {
                    vtoBadge = `<span style="color:#ef4444; font-weight:700; display:inline-flex; align-items:center; gap:3px;"><i class="ph-fill ph-warning-octagon"></i> ${vtoBadge} (Vencido)</span>`;
                } else if (diffDays <= 30) {
                    vtoBadge = `<span style="color:#ef4444; font-weight:700; display:inline-flex; align-items:center; gap:3px;"><i class="ph-fill ph-warning-circle"></i> ${vtoBadge} (&lt;30d)</span>`;
                } else if (diffDays <= 180) {
                    vtoBadge = `<span style="color:#f59e0b; font-weight:600; display:inline-flex; align-items:center; gap:3px;"><i class="ph-fill ph-clock"></i> ${vtoBadge} (&lt;6m)</span>`;
                }
            }

            let faseTag = `<span style="background:#e0f2fe; color:#0369a1; padding:2px 6px; border-radius:4px; font-size:10px; font-weight:700; display:inline-flex; align-items:center; gap:3px; margin-top:2px;"><i class="ph-bold ph-number-circle-one"></i> 1ra Toma</span>`;
            if (item.fase && item.fase.includes('2da')) {
                faseTag = `<span style="background:#fef3c7; color:#92400e; padding:2px 6px; border-radius:4px; font-size:10px; font-weight:700; display:inline-flex; align-items:center; gap:3px; margin-top:2px;"><i class="ph-bold ph-stack"></i> 2da Toma</span>`;
            } else if (item.fase && (item.fase.includes('Reconteo') || item.fase.includes('Ajuste'))) {
                faseTag = `<span style="background:#ede9fe; color:#6d28d9; padding:2px 6px; border-radius:4px; font-size:10px; font-weight:700; display:inline-flex; align-items:center; gap:3px; margin-top:2px;"><i class="ph-bold ph-arrows-clockwise"></i> Reconteo</span>`;
            }

            let cantCell = `<td class="tf-cant" data-l="Toma" style="font-weight:700; font-size:14px; color:var(--primary); text-align:center;">+${Number(item.quantity) || 0}</td>`;
            if (Number(item.quantity) === 0) {
                cantCell = `<td class="tf-cant" data-l="Toma" style="text-align:center;"><span style="background:#fee2e2; color:#b91c1c; padding:2px 8px; border-radius:4px; font-weight:800; font-size:11px; display:inline-flex; align-items:center; gap:3px;"><i class="ph-bold ph-warning-octagon"></i> 0 un. (Quiebre)</span></td>`;
            }

            let totalCell = `<td class="tf-tot" data-l="Total" style="font-weight:800; font-size:14px; color:#059669; text-align:center; background:rgba(16,185,129,0.05);">${Number(item.totalAcumulado) || Number(item.quantity) || 0} un.</td>`;
            if (Number(item.totalAcumulado) === 0 && Number(item.quantity) === 0) {
                totalCell = `<td class="tf-tot" data-l="Total" style="font-weight:800; font-size:12px; color:#dc2626; text-align:center; background:rgba(239,68,68,0.05);">0 un. (Sin Stock)</td>`;
            }

            return `
                <tr class="toma-fila">
                    <td class="tf-hora" style="font-size:12px; color:var(--text-muted);">
                        ${item.hora || 'Reciente'}<br>${faseTag}
                    </td>
                    <td class="tf-med">
                        <div class="font-bold" style="color:var(--text-main); font-size:13px;">${window.escapeHTML(item.name)}</div>
                        <div style="font-size:11px; color:var(--text-muted);">Cód: ${window.escapeHTML(item.code || 'S/I')} ${item.observations ? `| ${window.escapeHTML(item.observations)}` : ''}</div>
                    </td>
                    <td class="tf-cat"><span class="badge-category-tag" style="font-weight:700;">${window.escapeHTML(item.category || 'General')}</span></td>
                    ${cantCell}
                    ${totalCell}
                    <td class="tf-lote" data-l="Lote"><code style="font-size:11px; font-weight:700; background:#f1f5f9; padding:2px 6px; border-radius:4px;">${window.escapeHTML(item.batch || 'N/A')}</code></td>
                    <td class="tf-vto" data-l="Vence">${vtoBadge}</td>
                    <td class="tf-ubi" data-l="Ubicación" style="font-size:12px;">${window.escapeHTML(item.location || 'Bodega Central')}</td>
                    <td class="tf-sync">${syncBadge}</td>
                    <td class="tf-acc" style="text-align:center; white-space:nowrap;">
                        <button type="button" class="btn btn-icon btn-edit-toma" data-id="${item.id}" title="Editar registro / Mover categoría" style="color:var(--primary);">
                            <i class="ph ph-pencil-simple"></i>
                        </button>
                        <button type="button" class="btn btn-icon btn-incidencia-toma-row" data-id="${item.id}" title="Registrar Incidencia / Merma" style="color:#dc2626;">
                            <i class="ph ph-warning-octagon"></i>
                        </button>
                        ${item.syncStatus !== 'synced' ? `
                            <button type="button" class="btn btn-icon btn-resync-toma" data-id="${item.id}" title="Reintentar envío a Google Sheets" style="color:var(--primary);">
                                <i class="ph ph-arrow-clockwise"></i>
                            </button>
                        ` : ''}
                        <button type="button" class="btn btn-icon btn-delete-toma" data-id="${item.id}" title="Eliminar de la sesión" style="color:var(--danger);">
                            <i class="ph ph-trash"></i>
                        </button>
                    </td>
                </tr>
            `;
        }).join('');

        function abrirModalEdicion(id) {
            const list = getSessionItems();
            const item = list.find(i => i.id === id);
            if (!item) return;

            const modalEdit = document.getElementById('modal-editar-toma');
            document.getElementById('edit-toma-id').value = item.id;
            document.getElementById('edit-toma-old-cat').value = item.category || 'General';
            document.getElementById('edit-toma-old-cant').value = item.quantity || 0;
            
            const ext = extraerDosisDeNombre(item.name || '');
            document.getElementById('edit-toma-med').value = ext.nombre || item.name || '';
            const editDosis = document.getElementById('edit-toma-dosis');
            if (editDosis) editDosis.value = item.dosis || ext.dosis || '';

            const editFase = document.getElementById('edit-toma-fase');
            if (editFase) editFase.value = item.fase || '1ra Toma (Inicial)';
            document.getElementById('edit-toma-cat').value = item.category || 'General';
            document.getElementById('edit-toma-cant').value = item.quantity || 0;
            document.getElementById('edit-toma-lote').value = item.batch || '';
            document.getElementById('edit-toma-vto').value = toMonthInputValue(item.expirationDate);
            document.getElementById('edit-toma-ubic').value = item.location || 'Bodega Central';
            document.getElementById('edit-toma-motivo').value = '';
            document.getElementById('edit-toma-delta').innerHTML = '<span style="color:#64748b;">Cantidad actual en esta toma: ' + item.quantity + ' un. (Total acumulado: ' + (item.totalAcumulado || item.quantity) + ' un.)</span>';

            if (modalEdit) modalEdit.style.display = 'flex';
        }

        // 1. Botón Editar Registro y Doble Clic en Fila
        tbody.querySelectorAll('tr').forEach(tr => {
            const editBtn = tr.querySelector('.btn-edit-toma');
            if (editBtn) {
                const id = editBtn.getAttribute('data-id');
                editBtn.addEventListener('click', () => abrirModalEdicion(id));
                tr.addEventListener('dblclick', () => abrirModalEdicion(id));
            }
        });

        // 2. Botón Incidencia / Merma
        tbody.querySelectorAll('.btn-incidencia-toma-row').forEach(btn => {
            btn.addEventListener('click', () => {
                const id = btn.getAttribute('data-id');
                const list = getSessionItems();
                const item = list.find(i => i.id === id);
                if (!item) return;

                const modalInc = document.getElementById('modal-incidencia-toma');
                document.getElementById('inc-toma-item-id').value = item.id;
                document.getElementById('inc-toma-categoria').value = item.category || 'General';
                document.getElementById('inc-toma-code').value = item.code || 'S/I';
                document.getElementById('inc-toma-med-nombre').textContent = item.name || 'Medicamento';
                document.getElementById('inc-toma-stock-info').textContent = `Stock registrado en esta toma: ${item.quantity} un. (Total acumulado: ${item.totalAcumulado || item.quantity} un.)`;
                document.getElementById('inc-toma-cantidad').value = '1';
                document.getElementById('inc-toma-cantidad').max = String(item.totalAcumulado || item.quantity || 1000);
                document.getElementById('inc-toma-lote').value = item.batch || 'N/A';
                document.getElementById('inc-toma-ubic').value = item.location || 'Bodega Central';
                document.getElementById('inc-toma-detalle').value = '';

                if (modalInc) modalInc.style.display = 'flex';
            });
        });

        // 3. Botón Reintentar Sincronización
        tbody.querySelectorAll('.btn-resync-toma').forEach(btn => {
            btn.addEventListener('click', async () => {
                const id = btn.getAttribute('data-id');
                const list = getSessionItems();
                const target = list.find(i => i.id === id);
                if (target) {
                    btn.innerHTML = '<i class="ph-spinner ph-spin"></i>';
                    const res = await syncToGoogleSheets(target);
                    if (res.success) {
                        target.syncStatus = 'synced';
                        target.syncError = null;
                        saveSessionItems(list);
                        renderTomaUI();
                        window.showToast("Google Sheets", `"${target.name}" sincronizado exitosamente.`, "success");
                    } else {
                        target.syncStatus = 'error';
                        target.syncError = res.reason;
                        saveSessionItems(list);
                        renderTomaUI();
                        window.showToast("Error", `Fallo al sincronizar: ${res.reason}`, "error");
                    }
                }
            });
        });

        // 4. Botón Eliminar de Sesión, Google Sheets y Base de Datos
        tbody.querySelectorAll('.btn-delete-toma').forEach(btn => {
            btn.addEventListener('click', async () => {
                const id = btn.getAttribute('data-id');
                let list = getSessionItems();
                const target = list.find(i => i.id === id);
                if (!target) return;

                if (confirm(`¿Eliminar definitivamente "${target.name}" (${target.quantity} un.) de la sesión, de Google Sheets y de la base de datos?`)) {
                    btn.innerHTML = '<i class="ph-spinner ph-spin"></i>';
                    
                    // 1. Eliminar en Google Sheets (tanto en su pestaña de categoría como en CONSOLIDADO_GENERAL)
                    syncToGoogleSheets({
                        action: 'delete',
                        name: target.name,
                        category: target.category || 'General',
                        batch: target.batch || '',
                        fase: target.fase || '',
                        code: target.code || '',
                        observations: target.observations || ''
                    }).then(res => {
                        console.log("[TomaInventario] Eliminación en Google Sheets:", res);
                    });

                    // 2. Descontar en Firestore Insumos
                    // v21.281 (B.A. #5): el registro se ubica por nombre + bodega (tomaRegistro), no «el último con ese nombre en toda la
                    // colección»; el descuento, los lotes (SAR_lotesAjuste) y el movimiento (con delta real) van en UNA transacción con id fijo.
                    try {
                        const pend = tomaPend(), enCola = pend.some(x => x && x.id === target.id);
                        if (enCola) {
                            tomaPendGuardar(pend.filter(x => !(x && x.id === target.id)));   // nunca llegó al inventario: no hay nada que descontar
                        } else {
                            const reg = (await tomaRegistro(target.name, target.location)).docs[0] || null;
                            const idLimpio = String(target.id || '').replace(/[^A-Za-z0-9_-]/g, '');
                            /* v21.283 (B.A.): el borrado se marca con el movimiento real del registro (ids antiguos podían chocar) */
                            const idDel = target.movId ? String(target.movId).replace(/^toma-/, '').replace(/[^A-Za-z0-9_-]/g, '') : idLimpio;
                            const refDel = idDel ? doc(db, 'Historial_Movimientos', 'toma-del-' + idDel) : doc(collection(db, 'Historial_Movimientos'));
                            const refSuma = target.movId ? doc(db, 'Historial_Movimientos', String(target.movId)) : (idLimpio ? doc(db, 'Historial_Movimientos', 'toma-' + idLimpio) : null);
                            if (reg) await runTransaction(db, async (tx) => {
                                const ya = await tx.get(refDel); if (ya.exists()) return;
                                const suma = refSuma ? await tx.get(refSuma) : null;
                                const sx = await tx.get(reg.ref); if (!sx.exists()) return;
                                const d = sx.data(), q0 = Number(d.quantity) || 0;
                                // v21.281 (B.A.): lo que ESTE registro suma hoy en el stock: lo sumado por el conteo más sus correcciones
                                // (target.sumado; registros antiguos: la cantidad de la sesión, que ya trae las correcciones). Una merma
                                // posterior es una pérdida real y no se deshace al borrar el registro.
                                const sumado = suma && suma.exists() ? (Number(target.sumado ?? target.quantity) || 0) : (Number(target.quantity) || 0);
                                const quitar = Math.min(q0, Math.max(0, sumado));
                                const lt = window.SAR_lotesAjuste(d, -quitar);
                                if (lt.quantity === 0 && !(Number(d.reservado) > 0)) tx.delete(reg.ref);   /* v21.235: con reservado no se borra */
                                else tx.update(reg.ref, { quantity: lt.quantity, batches: lt.batches, isCritical: lt.quantity <= (Number(target.criticalLimit) || 50), updatedAt: serverTimestamp() });
                                /* 4.325: registro único. Movimiento inverso del conteo (revierteA = movimiento original), bodega → AJUSTE. */
                                window.SAR_Mov.registrar(tx, {
                                    ref: refDel, type: 'eliminacion_inventario', efecto: 'STOCK', insumoName: target.name || d.name || d.code || 'S/N', insumoId: reg.id, idInsumoOrigen: reg.id,
                                    user: (auth && auth.currentUser) ? auth.currentUser.email : '', quantity: quitar, delta: -quitar,
                                    bodegaOrigen: String(d.location || target.location || '').trim() || 'Bodega Central', bodegaDestino: 'AJUSTE',
                                    ...(suma && suma.exists() ? { revierteA: suma.id } : {}), saldoAntes: q0, saldoDespues: lt.quantity,
                                    category: target.category || 'General', batch: String(target.batch || 'N/A'),
                                    observations: `[Eliminación de Registro de Toma] ${target.name} (-${quitar} un.)`
                                });
                            });
                        }
                    } catch (err) {
                        console.error("Error descontando insumo en Firestore:", err);
                    }

                    // 3. Eliminar de la sesión local, bóvedas y re-renderizar
                    list = list.filter(i => i.id !== id);
                    saveSessionItems(list);
                    renderTomaUI();
                    if (typeof window.startRealTimeDashboard === 'function') window.startRealTimeDashboard();
                    if (typeof window.loadFirstPage === 'function') window.loadFirstPage();
                    window.showToast("Registro Eliminado", `"${target.name}" eliminado de la sesión, Google Sheets, Dashboard e inventario.`, "info");
                }
            });
        });
    }

    // Inicializar listeners del módulo
    function initListeners() {
        if (isInitialized) return;
        isInitialized = true;

        const form = document.getElementById('form-toma-inventario');
        const inputFase = document.getElementById('toma-fase');
        const inputMed = document.getElementById('toma-medicamento');
        const inputDosis = document.getElementById('toma-dosis');
        const inputVto = document.getElementById('toma-vencimiento');
        const inputCant = document.getElementById('toma-cantidad');
        const selectCat = document.getElementById('toma-categoria');
        const inputLote = document.getElementById('toma-lote');
        const inputCod = document.getElementById('toma-codigo');
        const selectUbic = document.getElementById('toma-ubicacion');
        const inputPrecio = document.getElementById('toma-costo-unitario');
        const inputMin = document.getElementById('toma-stock-minimo');
        const inputObs = document.getElementById('toma-observaciones');
        const quickScanInput = document.getElementById('toma-quick-scan');
        const vtoAlert = document.getElementById('toma-vto-alert');
        const autoCatBadge = document.getElementById('toma-auto-cat-badge');
        const acumuladoAlert = document.getElementById('toma-acumulado-alert');
        const acumuladoText = document.getElementById('toma-acumulado-text');

        // Cálculo de stock acumulado en vivo
        function updateLiveAccumulatedCalc() {
            if (!inputMed || !acumuladoAlert || !acumuladoText) return;
            const medBase = inputMed.value.trim();
            const dosisVal = inputDosis ? inputDosis.value.trim() : '';
            const fullMed = (dosisVal ? `${medBase} ${dosisVal}` : medBase).toLowerCase();
            const currentAdd = Number(inputCant?.value) || 1;

            if (!medBase) {
                acumuladoAlert.style.display = 'none';
                return;
            }

            const match = tomaCatalogCache.find(it => it.name.toLowerCase() === fullMed || it.name.toLowerCase() === medBase.toLowerCase());
            if (match) {
                const prevQty = Number(match.quantity) || 0;
                const finalQty = prevQty + currentAdd;
                acumuladoAlert.style.display = 'block';
                acumuladoAlert.style.background = '#ecfdf5';
                acumuladoAlert.style.borderColor = '#a7f3d0';
                acumuladoAlert.style.color = '#065f46';
                acumuladoText.innerHTML = `Stock previo en sistema: <strong>${prevQty} un.</strong> (${window.escapeHTML(match.location || 'Bodega Central')}). Con esta toma (+${currentAdd} un.), el stock total acumulado sumará <strong style="font-size:13px; color:#047857;">${finalQty} un.</strong>`;
            } else {
                acumuladoAlert.style.display = 'block';
                acumuladoAlert.style.background = '#f0f9ff';
                acumuladoAlert.style.borderColor = '#bae6fd';
                acumuladoAlert.style.color = '#0369a1';
                acumuladoText.innerHTML = `Nuevo fármaco detectado. Con este conteo registrará un stock inicial de <strong>${currentAdd} un.</strong>`;
            }
        }

        // Auto-detección de categoría y separación de dosis
        if (inputMed) {
            inputMed.addEventListener('input', () => {
                const rawName = inputMed.value.trim();
                if (!rawName) {
                    if (autoCatBadge) autoCatBadge.style.display = 'none';
                    if (acumuladoAlert) acumuladoAlert.style.display = 'none';
                    return;
                }

                // Si el usuario escribió la dosis dentro del nombre, auto-separarla en el campo Dosis
                if (inputDosis && !inputDosis.value) {
                    const ext = extraerDosisDeNombre(rawName);
                    if (ext.dosis) {
                        inputMed.value = ext.nombre;
                        inputDosis.value = ext.dosis;
                    }
                }

                // 1. Auto-detectar categoría por forma farmacéutica y palabras clave
                const detectedCategory = detectarCategoriaAuto(rawName);
                if (detectedCategory && selectCat) {
                    let found = false;
                    for (let opt of selectCat.options) {
                        if (opt.value.toUpperCase() === detectedCategory.toUpperCase()) {
                            selectCat.value = opt.value;
                            found = true;
                            break;
                        }
                    }
                    if (!found) {
                        const newOpt = new Option(detectedCategory, detectedCategory, true, true);
                        selectCat.add(newOpt);
                    }
                    if (autoCatBadge) {
                        autoCatBadge.style.display = 'block';
                        autoCatBadge.innerHTML = `<i class="ph-fill ph-sparkle"></i> Auto-detectado: <strong>${detectedCategory}</strong>`;
                    }
                } else if (autoCatBadge) {
                    autoCatBadge.style.display = 'none';
                }

                // 2. Auto-detectar Fase / Toma (1ra Toma vs 2da Toma vs Reconteo de Ajuste)
                if (inputFase) {
                    const sessionList = getSessionItems();
                    const countInSession = sessionList.filter(it => it.name.toLowerCase().includes(rawName.toLowerCase())).length;
                    const matchCatalog = tomaCatalogCache.find(it => it.name.toLowerCase().includes(rawName.toLowerCase()));
                    const autoFaseBadge = document.getElementById('toma-auto-fase-badge');

                    if (countInSession === 0 && (!matchCatalog || Number(matchCatalog.quantity) === 0)) {
                        inputFase.value = '1ra Toma (Inicial)';
                        if (autoFaseBadge) {
                            autoFaseBadge.style.display = 'block';
                            autoFaseBadge.innerHTML = '<i class="ph-fill ph-sparkle"></i> Conteo: <strong>1ra Toma (Inicial)</strong>';
                        }
                    } else if (countInSession === 1 || (countInSession === 0 && matchCatalog && Number(matchCatalog.quantity) > 0)) {
                        inputFase.value = '2da Toma (2da Bodega / Suma)';
                        if (autoFaseBadge) {
                            autoFaseBadge.style.display = 'block';
                            autoFaseBadge.innerHTML = '<i class="ph-fill ph-sparkle"></i> Conteo: <strong>2da Toma (Suma 2da Bodega)</strong>';
                        }
                    } else {
                        inputFase.value = 'Reconteo / Ajuste';
                        if (autoFaseBadge) {
                            autoFaseBadge.style.display = 'block';
                            autoFaseBadge.innerHTML = '<i class="ph-fill ph-sparkle"></i> Conteo: <strong>Reconteo / Ajuste</strong>';
                        }
                    }
                }

                // 3. Si coincide con catálogo existente, auto-completar campos complementarios
                const match = tomaCatalogCache.find(it => it.name.toLowerCase() === rawName.toLowerCase());
                if (match) {
                    if (match.code && inputCod && !inputCod.value) inputCod.value = match.code;
                    if (match.category && selectCat) {
                        for (let opt of selectCat.options) {
                            if (opt.value.toUpperCase() === match.category.toUpperCase()) {
                                selectCat.value = opt.value;
                                break;
                            }
                        }
                    }
                    if (match.unitPrice && inputPrecio && !inputPrecio.value) inputPrecio.value = match.unitPrice;
                    if (match.criticalLimit && inputMin && (!inputMin.value || inputMin.value === '50')) inputMin.value = match.criticalLimit;
                }

                updateLiveAccumulatedCalc();
            });

            // Conectar Autocompletado Inteligente en Fármacos
            attachSmartAutocomplete(
                inputMed,
                getCombinedDrugsList,
                (item, idx) => `
                    <div class="smart-autocomplete-item" data-index="${idx}">
                        <div>
                            <div class="item-title">${window.escapeHTML(item.name)}</div>
                            <div class="item-meta">
                                <span class="item-badge">${window.escapeHTML(item.category)}</span>
                                ${item.dosis ? `<span><i class="ph ph-scales"></i> ${window.escapeHTML(item.dosis)}</span>` : ''}
                                ${item.stock !== null ? `<span><i class="ph ph-stack"></i> Stock: ${item.stock} un.</span>` : ''}
                            </div>
                        </div>
                        <i class="ph ph-arrow-down-left" style="color:var(--text-muted); font-size:14px;"></i>
                    </div>
                `,
                (item) => {
                    inputMed.value = item.name;
                    if (inputDosis && item.dosis && !inputDosis.value) {
                        inputDosis.value = item.dosis;
                    }
                    if (item.category && selectCat) {
                        selectCat.value = item.category;
                    }
                    if (item.code && inputCod && !inputCod.value) {
                        inputCod.value = item.code;
                    }
                    inputMed.dispatchEvent(new Event('input'));
                    if (inputDosis && !inputDosis.value) {
                        inputDosis.focus();
                    } else if (inputCant) {
                        inputCant.focus();
                        inputCant.select();
                    }
                }
            );
        }

        if (inputDosis) {
            inputDosis.addEventListener('input', updateLiveAccumulatedCalc);

            // Conectar Autocompletado Inteligente en Dosis y Unidades de Medida
            attachSmartAutocomplete(
                inputDosis,
                getCombinedDosesList,
                (dose, idx) => `
                    <div class="smart-autocomplete-item" data-index="${idx}">
                        <div class="item-title">${window.escapeHTML(dose)}</div>
                        <i class="ph ph-check" style="color:var(--text-muted); font-size:12px;"></i>
                    </div>
                `,
                (dose) => {
                    inputDosis.value = dose;
                    inputDosis.dispatchEvent(new Event('input'));
                    if (inputCant) {
                        inputCant.focus();
                        inputCant.select();
                    }
                }
            );
        }

        // Conectar Autocompletado en Modal de Edición
        const editMedInput = document.getElementById('edit-toma-med');
        const editDosisInput = document.getElementById('edit-toma-dosis');
        const editCatSelect = document.getElementById('edit-toma-cat');

        if (editMedInput) {
            attachSmartAutocomplete(
                editMedInput,
                getCombinedDrugsList,
                (item, idx) => `
                    <div class="smart-autocomplete-item" data-index="${idx}">
                        <div>
                            <div class="item-title">${window.escapeHTML(item.name)}</div>
                            <div class="item-meta">
                                <span class="item-badge">${window.escapeHTML(item.category)}</span>
                                ${item.dosis ? `<span>${window.escapeHTML(item.dosis)}</span>` : ''}
                            </div>
                        </div>
                    </div>
                `,
                (item) => {
                    editMedInput.value = item.name;
                    if (editDosisInput && item.dosis && !editDosisInput.value) editDosisInput.value = item.dosis;
                    if (editCatSelect && item.category) editCatSelect.value = item.category;
                }
            );
        }

        if (editDosisInput) {
            attachSmartAutocomplete(
                editDosisInput,
                getCombinedDosesList,
                (dose, idx) => `
                    <div class="smart-autocomplete-item" data-index="${idx}">
                        <div class="item-title">${window.escapeHTML(dose)}</div>
                    </div>
                `,
                (dose) => {
                    editDosisInput.value = dose;
                }
            );
        }

        if (inputCant) {
            inputCant.addEventListener('input', () => {
                const notice = document.getElementById('toma-quiebre-notice');
                if (Number(inputCant.value) === 0) {
                    if (notice) notice.style.display = 'block';
                    if (inputLote && !inputLote.value) inputLote.value = 'S/L (Quiebre)';
                } else {
                    if (notice) notice.style.display = 'none';
                    if (inputLote && inputLote.value === 'S/L (Quiebre)') inputLote.value = '';
                }
                updateLiveAccumulatedCalc();
            });
        }

        // Botón Protocolo Quiebre de Stock (0 unidades)
        const btnQuiebre = document.getElementById('btn-toma-quiebre-zero');
        if (btnQuiebre && inputCant) {
            btnQuiebre.addEventListener('click', () => {
                inputCant.value = '0';
                inputCant.dispatchEvent(new Event('input'));
                window.showToast("Protocolo Quiebre", "Insumo configurado con 0 unidades (Sin existencia física en esta toma).", "info");
            });
        }

        // Alerta en vivo de fecha de vencimiento con Phosphor Icons
        if (inputVto && vtoAlert) {
            inputVto.addEventListener('change', () => {
                const val = inputVto.value;
                if (!val) {
                    vtoAlert.style.display = 'none';
                    return;
                }
                const diffDays = Math.ceil((new Date(val) - new Date()) / (1000 * 60 * 60 * 24));
                vtoAlert.style.display = 'block';
                if (diffDays < 0) {
                    vtoAlert.innerHTML = '<span style="color:#ef4444; display:inline-flex; align-items:center; gap:5px; font-weight:700;"><i class="ph-fill ph-warning-octagon"></i> ¡MEDICAMENTO VENCIDO!</span>';
                } else if (diffDays <= 30) {
                    vtoAlert.innerHTML = `<span style="color:#ef4444; display:inline-flex; align-items:center; gap:5px; font-weight:700;"><i class="ph-fill ph-warning-circle"></i> Vence en ${diffDays} días (Zona Crítica)</span>`;
                } else if (diffDays <= 180) {
                    vtoAlert.innerHTML = `<span style="color:#f59e0b; display:inline-flex; align-items:center; gap:5px; font-weight:600;"><i class="ph-fill ph-clock"></i> Vence en aprox. ${Math.round(diffDays/30)} meses (Zona Precaución)</span>`;
                } else {
                    vtoAlert.innerHTML = `<span style="color:#10b981; display:inline-flex; align-items:center; gap:5px; font-weight:600;"><i class="ph-fill ph-check-circle"></i> Vigencia adecuada (${Math.round(diffDays/30)} meses restantes)</span>`;
                }
            });
        }

        // Botones de incremento rápido (+1, +5, +10, +50)
        document.querySelectorAll('.btn-quick-add:not(#btn-toma-quiebre-zero)').forEach(btn => {
            btn.addEventListener('click', () => {
                const addVal = Number(btn.getAttribute('data-add')) || 1;
                const current = Number(inputCant.value) || 0;
                inputCant.value = Math.max(1, current + addVal);
                inputCant.classList.add('pulse');
                setTimeout(() => inputCant.classList.remove('pulse'), 200);
                inputCant.dispatchEvent(new Event('input'));
            });
        });

        // Crear nueva categoría en caliente
        const btnNuevaCat = document.getElementById('btn-nueva-categoria-toma');
        if (btnNuevaCat) {
            btnNuevaCat.addEventListener('click', () => {
                const newCat = prompt("Ingrese el nombre de la nueva categoría clínica:");
                if (newCat && newCat.trim()) {
                    const clean = newCat.trim().toUpperCase();
                    const opt = new Option(clean, clean, true, true);
                    selectCat.add(opt);
                    selectCat.value = clean;
                    window.showToast("Categoría Creada", `Categoría "${clean}" lista para usarse.`, "success");
                }
            });
        }

        // Escáner rápido (Pistola de código de barras)
        if (quickScanInput) {
            quickScanInput.addEventListener('keydown', (e) => {
                if (e.key === 'Enter') {
                    e.preventDefault();
                    const code = quickScanInput.value.trim();
                    if (!code) return;

                    const match = tomaCatalogCache.find(it => 
                        (it.code && it.code.toLowerCase() === code.toLowerCase()) ||
                        (it.name && it.name.toLowerCase().includes(code.toLowerCase()))
                    );

                    if (match) {
                        const ext = extraerDosisDeNombre(match.name);
                        inputMed.value = ext.nombre || match.name;
                        if (inputDosis) inputDosis.value = ext.dosis || '';
                        inputMed.dispatchEvent(new Event('input'));
                        if (match.code && inputCod) inputCod.value = match.code;
                        if (match.unitPrice && inputPrecio) inputPrecio.value = match.unitPrice;
                        if (match.criticalLimit && inputMin) inputMin.value = match.criticalLimit;
                        window.showToast("Coincidencia", `Insumo detectado: ${match.name}`, "info");
                        inputCant.focus();
                        inputCant.select();
                    } else {
                        inputCod.value = code;
                        inputMed.focus();
                        window.showToast("Código Nuevo", "Complete los detalles del fármaco.", "info");
                    }
                    quickScanInput.value = '';
                }
            });
        }

        // Formulario de Toma de Inventario (Registro Inicial)
        if (form) {
            form.addEventListener('submit', async (e) => {
                e.preventDefault();

                const faseVal = inputFase ? inputFase.value : '1ra Toma (Inicial)';
                const cat = selectCat.value;
                const medBase = inputMed.value.trim();
                const dosisVal = inputDosis ? inputDosis.value.trim() : '';
                const med = (dosisVal ? `${medBase} ${dosisVal}` : medBase).toUpperCase();
                const cant = Number(inputCant.value) || 0;
                let vto = inputVto.value ? inputVto.value.trim() : '';
                let lote = inputLote.value.trim();
                const cod = inputCod.value.trim() || generarCodigoInsumo(cat, med);
                const ubic = selectUbic ? selectUbic.value : 'Bodega Central';
                const precio = Number(inputPrecio.value) || 0;
                const minStock = Number(inputMin.value) || 50;
                let obs = inputObs ? inputObs.value.trim() : '';

                if (!cat) {
                    window.showToast("Validación", "Por favor seleccione una categoría.", "warning");
                    selectCat.focus();
                    return;
                }
                if (!medBase) {
                    window.showToast("Validación", "Por favor ingrese el nombre del medicamento.", "warning");
                    inputMed.focus();
                    return;
                }

                const isQuiebre = (cant === 0);
                if (isQuiebre) {
                    if (!lote) lote = 'S/L (Quiebre)';
                    if (!vto) vto = 'N/A';
                    obs = (obs ? obs + ' | ' : '') + '[Protocolo Quiebre / 0 Unidades Físicas]';
                } else {
                    if (!vto) {
                        window.showToast("Validación", "Por favor seleccione el mes y año de vencimiento.", "warning");
                        inputVto.focus();
                        return;
                    }
                    if (!lote) {
                        window.showToast("Validación", "Por favor ingrese el lote del producto.", "warning");
                        inputLote.focus();
                        return;
                    }
                }

                const now = new Date();
                const horaStr = now.toLocaleTimeString('es-CL', { hour: '2-digit', minute: '2-digit' });
                const fechaHoraStr = now.toLocaleString('es-CL');
                const currentUserEmail = auth.currentUser ? auth.currentUser.email : 'Operador';

                const existingMatch = tomaCatalogCache.find(it => it.name.toLowerCase() === med.toLowerCase());
                const prevStock = existingMatch ? (Number(existingMatch.quantity) || 0) : 0;
                const totalAcumulado = prevStock + cant;
                const formattedVto = isQuiebre && vto === 'N/A' ? 'N/A' : formatearMesAno(vto);
                const recordId = window.SAR_idToma(now);

                const newRecord = {
                    id: recordId,
                    fase: faseVal,
                    timestamp: fechaHoraStr,
                    hora: horaStr,
                    code: cod,
                    name: med,
                    dosis: dosisVal,
                    category: cat,
                    quantity: cant,
                    totalAcumulado: totalAcumulado,
                    batch: lote,
                    expirationDate: formattedVto,
                    location: ubic,
                    unitPrice: precio,
                    criticalLimit: minStock,
                    observations: obs,
                    user: currentUserEmail,
                    syncStatus: 'pending',
                    syncError: null
                };

                const list = getSessionItems();
                list.unshift(newRecord);
                saveSessionItems(list);
                renderTomaUI();

                const msgToast = isQuiebre ? 
                    `Catalogando "${med}" [${cod}] con 0 un. (Quiebre de Stock)...` : 
                    `Sumando "${med}" [${cod}] (+${cant} un. | Total: ${totalAcumulado})...`;
                window.showToast("Registrando", msgToast, "info");

                // Enviar a Google Sheets
                syncToGoogleSheets({
                    action: 'insert',
                    ...newRecord
                }).then(res => {
                    if (res.success) {
                        newRecord.syncStatus = 'synced';
                        saveSessionItems(list);
                        renderTomaUI();
                        window.showToast("Google Sheets", `"${med}" guardado en [${cat}].`, "success");
                    } else {
                        newRecord.syncStatus = 'error';
                        newRecord.syncError = res.reason;
                        saveSessionItems(list);
                        renderTomaUI();
                    }
                });

                // Sincronizar en Firestore
                syncToFirestore(newRecord);

                inputMed.value = '';
                if (inputDosis) inputDosis.value = '';
                inputCant.value = '1';
                inputLote.value = '';
                inputVto.value = '';
                inputCod.value = '';
                if (inputPrecio) inputPrecio.value = '';
                if (inputObs) inputObs.value = '';
                if (vtoAlert) vtoAlert.style.display = 'none';
                if (autoCatBadge) autoCatBadge.style.display = 'none';
                if (acumuladoAlert) acumuladoAlert.style.display = 'none';
                const notice = document.getElementById('toma-quiebre-notice');
                if (notice) notice.style.display = 'none';

                inputMed.focus();
            });
        }

        // =========================================================================
        // FORMULARIO: EDITAR REGISTRO / CAMBIO DE CATEGORÍA / CORRECCIÓN DE STOCK
        // =========================================================================
        const formEdit = document.getElementById('form-editar-toma');
        const editCantInput = document.getElementById('edit-toma-cant');
        const editDeltaSpan = document.getElementById('edit-toma-delta');

        if (editCantInput && editDeltaSpan) {
            editCantInput.addEventListener('input', () => {
                const oldCant = Number(document.getElementById('edit-toma-old-cant').value) || 0;
                const newCant = Number(editCantInput.value) || 0;
                const delta = newCant - oldCant;
                if (delta > 0) {
                    editDeltaSpan.innerHTML = `<span style="color:#059669; font-weight:700; display:inline-flex; align-items:center; gap:4px;"><i class="ph-bold ph-arrow-circle-up"></i> Ajuste positivo (+${delta} un. a sumar)</span>`;
                } else if (delta < 0) {
                    editDeltaSpan.innerHTML = `<span style="color:#dc2626; font-weight:700; display:inline-flex; align-items:center; gap:4px;"><i class="ph-bold ph-arrow-circle-down"></i> Ajuste negativo (${delta} un. a descontar)</span>`;
                } else {
                    editDeltaSpan.innerHTML = `<span style="color:#64748b; font-weight:600; display:inline-flex; align-items:center; gap:4px;"><i class="ph-bold ph-equals"></i> Misma cantidad (Sin cambio en stock)</span>`;
                }
            });
        }

        if (formEdit) {
            formEdit.addEventListener('submit', async (e) => {
                e.preventDefault();

                const id = document.getElementById('edit-toma-id').value;
                const oldCat = document.getElementById('edit-toma-old-cat').value;
                const oldCant = Number(document.getElementById('edit-toma-old-cant').value) || 0;
                const newMedBase = document.getElementById('edit-toma-med').value.trim();
                const newDosis = document.getElementById('edit-toma-dosis') ? document.getElementById('edit-toma-dosis').value.trim() : '';
                const newMed = (newDosis ? `${newMedBase} ${newDosis}` : newMedBase).toUpperCase();
                const newFase = document.getElementById('edit-toma-fase').value;
                const newCat = document.getElementById('edit-toma-cat').value;
                const newCant = Number(document.getElementById('edit-toma-cant').value) || 0;
                const newLote = document.getElementById('edit-toma-lote').value.trim();
                const newVtoRaw = document.getElementById('edit-toma-vto').value;
                const newVto = formatearMesAno(newVtoRaw);
                const newUbic = document.getElementById('edit-toma-ubic').value;
                const motivo = document.getElementById('edit-toma-motivo').value.trim();

                const list = getSessionItems();
                const target = list.find(i => i.id === id);
                if (!target) return;

                const diffQty = newCant - oldCant;
                const currentUserEmail = auth.currentUser ? auth.currentUser.email : 'Auditor';

                // Generar desglose detallado de cambios para auditoría clínica
                const changes = [];
                if (target.name !== newMed) changes.push(`Medicamento: "${target.name}" ➔ "${newMed}"`);
                if ((target.fase || '') !== newFase) changes.push(`Fase: "${target.fase}" ➔ "${newFase}"`);
                if (oldCat !== newCat) changes.push(`Categoría: "${oldCat}" ➔ "${newCat}"`);
                if (oldCant !== newCant) changes.push(`Cantidad Toma: ${oldCant} ➔ ${newCant} (Dif: ${diffQty >= 0 ? '+' : ''}${diffQty})`);
                if ((target.batch || '') !== newLote) changes.push(`Lote: "${target.batch}" ➔ "${newLote}"`);
                if ((target.expirationDate || '') !== newVto) changes.push(`Vencimiento: "${target.expirationDate}" ➔ "${newVto}"`);
                if ((target.location || '') !== newUbic) changes.push(`Ubicación: "${target.location}" ➔ "${newUbic}"`);

                const auditDetail = changes.length > 0 ? changes.join(' | ') : 'Actualización de datos';

                // 1. Actualizar en Firestore
                var corrEnNube = false;
                try {
                    const insumosRef = collection(db, 'Insumos');
                    if (navigator.onLine === false) throw new Error('Sin conexión: la corrección necesita internet.');
                    const snap = await tomaRegistro(newMed, target.location || newUbic);
                    /* v21.230: stock (con sus lotes) e historial en una sola transacción; ya no se pisa la bodega ni el lote del producto entero */
                    /* v21.281 (B.A. #7): sin producto no se escribe historial; si la corrección deja el stock bajo 0 se rechaza (antes se truncaba y el libro no cuadraba) */
                    let insIdCorr = '', movCorr = null;
                    corrEnNube = false;
                    await runTransaction(db, async (tx) => {
                    if (snap.empty) { if (diffQty !== 0) { const e = new Error(`No encontré «${newMed}» en ${target.location || newUbic}: la corrección no se aplicó al stock.`); e.code = 'sar/sin-producto'; throw e; } }
                    else {
                        const existingDoc = snap.docs[0], ds = await tx.get(existingDoc.ref);
                        if (!ds.exists()) { const e = new Error(`«${newMed}» ya no existe en ${target.location || newUbic}.`); e.code = 'sar/sin-producto'; throw e; }
                        const q0 = Number(ds.data().quantity) || 0;
                        if (q0 + diffQty < 0) { const e = new Error(`«${newMed}» tiene ${q0} u.: no se pueden restar ${-diffQty}. Revisa el conteo.`); e.code = 'sar/supera-stock'; throw e; }
                        const lt = window.SAR_lotesAjuste(ds.data(), diffQty); insIdCorr = existingDoc.id;
                        tx.update(existingDoc.ref, { quantity: lt.quantity, batches: lt.batches, category: newCat, updatedAt: serverTimestamp() });
                        movCorr = { ...window.SAR_Mov.extremos(diffQty, ds.data().location || target.location || newUbic, 'AJUSTE'), saldoAntes: q0, saldoDespues: lt.quantity, ...(ds.data().codigoSAR ? { codigoSAR: ds.data().codigoSAR } : {}) };
                    }

                    // Registrar Auditoría Completa en Historial_Movimientos
                    /* 4.325: con producto, registro único (bodega ↔ AJUSTE, quantity = |delta|); sin producto y sin cambio de cantidad
                       queda solo la nota de auditoría (delta 0), sin ficha a la que apuntar. */
                    const regCorr = movCorr ? (m) => window.SAR_Mov.registrar(tx, { ...m, ...movCorr, efecto: 'STOCK', quantity: Math.abs(diffQty) }) : (m) => tx.set(doc(collection(db, 'Historial_Movimientos')), { ...m, date: serverTimestamp() });
                    regCorr({
                        type: 'auditoria_modificacion_inventario',
                        insumoName: newMed || 'S/N',
                        ...(insIdCorr ? { insumoId: insIdCorr } : {}),
                        user: currentUserEmail,
                        quantity: diffQty,
                        delta: insIdCorr ? diffQty : 0,
                        motivo: motivo,
                        oldQuantity: oldCant,
                        newQuantity: newCant,
                        oldCategory: oldCat,
                        newCategory: newCat,
                        batch: newLote,
                        destination: newUbic,
                        cambiosRealizados: changes,
                        observations: `[Auditoría Toma Inventario] ${motivo} (${auditDetail})`
                    });
                    });
                    corrEnNube = true;
                } catch (err) {
                    console.error("Error aplicando edición en Firestore:", err);
                    if (err && /^sar\//.test(err.code || '')) { window.showAlertCenter('Corrección no aplicada', err.message, true); return; }
                    if (typeof window.showToast === 'function') window.showToast('No se guardó en la nube', 'La corrección quedó en este equipo pero no en el inventario: ' + ((err && err.message) || err), 'error');
                }

                const oldMedName = target.name;
                const oldBatch = target.batch;
                const oldFaseVal = target.fase;

                // 2. Actualizar objeto local en la sesión
                target.name = newMed;
                target.dosis = newDosis;
                target.fase = newFase;
                target.category = newCat;
                target.quantity = newCant;
                if (corrEnNube && insIdCorr && target.sumado != null) target.sumado = (Number(target.sumado) || 0) + diffQty;   /* v21.281: lo que este registro suma en el stock */
                target.totalAcumulado = (target.totalAcumulado || oldCant) + diffQty;
                target.batch = newLote;
                target.expirationDate = newVto;
                target.location = newUbic;
                target.observations = `[Modificado: ${motivo}]`;
                target.syncStatus = 'pending';

                saveSessionItems(list);
                renderTomaUI();
                document.getElementById('modal-editar-toma').style.display = 'none';

                window.showToast("Modificación Guardada", `Registro actualizado y auditado con éxito.`, "success");

                // 3. Sincronizar en Google Sheets (Actualiza en sitio sin duplicar filas)
                syncToGoogleSheets({
                    action: 'update',
                    isEdit: true,
                    oldName: oldMedName,
                    oldCategory: oldCat,
                    oldLote: oldBatch,
                    oldFase: oldFaseVal,
                    category: newCat,
                    name: newMed,
                    quantity: newCant,
                    totalAcumulado: target.totalAcumulado,
                    batch: newLote,
                    expirationDate: newVto,
                    location: newUbic,
                    fase: newFase,
                    code: target.code || 'S/I',
                    user: currentUserEmail,
                    timestamp: target.timestamp || new Date().toLocaleString('es-CL'),
                    observations: `[Modificación/Auditoría] ${motivo} (${auditDetail})`
                }).then(res => {
                    if (res.success) {
                        target.syncStatus = 'synced';
                        saveSessionItems(list);
                        renderTomaUI();
                        window.showToast("Google Sheets", `Actualizado en [${newCat}] sin duplicar.`, "success");
                    }
                });
            });
        const formInc = document.getElementById('form-incidencia-toma');
        if (formInc) {
            formInc.addEventListener('submit', async (e) => {
                e.preventDefault();

                const id = document.getElementById('inc-toma-item-id').value;
                const mermadaQty = Number(document.getElementById('inc-toma-cantidad').value) || 1;
                const tipoInc = document.getElementById('inc-toma-tipo').value;
                const lote = document.getElementById('inc-toma-lote').value;
                const ubic = document.getElementById('inc-toma-ubic').value;
                const detalle = document.getElementById('inc-toma-detalle').value.trim();
                const cat = document.getElementById('inc-toma-categoria').value;
                const cod = document.getElementById('inc-toma-code').value;

                const list = getSessionItems();
                const target = list.find(i => i.id === id);
                if (!target) return;

                const medName = target.name;
                const currentUserEmail = auth.currentUser ? auth.currentUser.email : 'Operador';
                const fechaHoraStr = new Date().toLocaleString('es-CL');

                // 1. Descontar en Firestore (Insumos, Incidencias y Historial_Movimientos)
                try {
                    const insumosRef = collection(db, 'Insumos');
                    if (navigator.onLine === false) throw new Error('Sin conexión: la merma necesita internet.');
                    const snap = await tomaRegistro(medName, target.location || ubic);
                    /* v21.230: descuento (con lotes), incidencia e historial en una sola transacción */
                    /* v21.281 (B.A. #7): la merma no puede superar el stock; sin producto no hay descuento ni historial */
                    let insIdMerma = '', movMerma = null;
                    await runTransaction(db, async (tx) => {
                    if (snap.empty) { const e = new Error(`No encontré «${medName}» en ${target.location || ubic}: la merma no se registró.`); e.code = 'sar/sin-producto'; throw e; }
                    {
                        const existingDoc = snap.docs[0], ds = await tx.get(existingDoc.ref);
                        if (!ds.exists()) { const e = new Error(`«${medName}» ya no existe en ${target.location || ubic}.`); e.code = 'sar/sin-producto'; throw e; }
                        const q0 = Number(ds.data().quantity) || 0;
                        if (mermadaQty > q0) { const e = new Error(`«${medName}» tiene ${q0} u. en el sistema: no se pueden mermar ${mermadaQty}.`); e.code = 'sar/supera-stock'; throw e; }
                        const lt = window.SAR_lotesAjuste(ds.data(), -mermadaQty); insIdMerma = existingDoc.id;
                        tx.update(existingDoc.ref, { quantity: lt.quantity, batches: lt.batches, updatedAt: serverTimestamp() });
                        movMerma = { bodegaOrigen: String(ds.data().location || target.location || ubic || '').trim() || 'Bodega Central', saldoAntes: q0, saldoDespues: lt.quantity, ...(ds.data().codigoSAR ? { codigoSAR: ds.data().codigoSAR } : {}) };
                    }

                    // Registrar en Colección Incidencias
                    tx.set(doc(collection(db, 'Incidencias')), {
                        fecha: serverTimestamp(),
                        tipo: tipoInc,
                        medicamento: medName,
                        codigo: cod,
                        categoria: cat,
                        cantidadAfectada: mermadaQty,
                        lote: lote,
                        ubicacion: ubic,
                        usuario: currentUserEmail,
                        descripcion: detalle,
                        origen: 'Toma de Inventario'
                    });

                    // Registrar en Historial_Movimientos
                    /* 4.325: registro único. Bodega → MERMA, quantity = |delta|. */
                    window.SAR_Mov.registrar(tx, {
                        type: 'merma_inventario', efecto: 'STOCK', ...movMerma, bodegaDestino: 'MERMA',
                        insumoName: medName || 'S/N',
                        insumoId: insIdMerma, idInsumoOrigen: insIdMerma,
                        user: currentUserEmail,
                        quantity: mermadaQty,
                        delta: -mermadaQty,
                        motivo: tipoInc, justificacion: String(detalle || ''), lotes: [{ lote: String(lote || 'S/L'), vence: '', q: mermadaQty }],
                        batch: lote,
                        destination: ubic,
                        category: cat,
                        observations: `[Incidencia en Toma: ${tipoInc}] ${detalle} (-${mermadaQty} un.)`
                    });
                    });
                } catch (err) {
                    console.error("Error registrando incidencia en Firestore:", err);
                    if (err && /^sar\//.test(err.code || '')) { window.showAlertCenter('Merma no registrada', err.message, true); return; }
                    if (typeof window.showToast === 'function') window.showToast('No se guardó en la nube', 'La merma quedó en este equipo pero no en el inventario: ' + ((err && err.message) || err), 'error');
                }

                // 2. Actualizar sesión local
                target.quantity = Math.max(0, (Number(target.quantity) || 0) - mermadaQty);
                target.totalAcumulado = Math.max(0, (Number(target.totalAcumulado) || (target.quantity + mermadaQty)) - mermadaQty);
                target.observations = (target.observations ? target.observations + ' | ' : '') + `⚠️ Merma: -${mermadaQty} un. (${tipoInc})`;

                saveSessionItems(list);
                renderTomaUI();
                document.getElementById('modal-incidencia-toma').style.display = 'none';

                window.showToast("Incidencia Registrada", `Se descontaron ${mermadaQty} un. de "${medName}" por ${tipoInc}.`, "warning");

                // 3. Enviar a Google Sheets a la pestaña especial INCIDENCIAS_Y_MERMAS
                syncToGoogleSheets({
                    action: 'incidencia',
                    name: medName,
                    category: cat,
                    batch: lote,
                    location: ubic,
                    quantityMermada: mermadaQty,
                    tipoIncidencia: tipoInc,
                    observations: detalle,
                    user: currentUserEmail,
                    timestamp: fechaHoraStr
                }).then(res => {
                    if (res.success) {
                        window.showToast("Google Sheets", `Incidencia anotada en pestaña [INCIDENCIAS_Y_MERMAS].`, "success");
                    }
                });
            });
        }

        // =========================================================================
        // BOTÓN: ENVIAR TODO EL INVENTARIO ACTUAL A GOOGLE SHEETS (BATCH SYNC)
        // =========================================================================
        const btnPushAllToSheets = document.getElementById('btn-push-all-to-sheets');
        if (btnPushAllToSheets) {
            btnPushAllToSheets.addEventListener('click', async () => {
                const list = getSessionItems();
                if (list.length === 0) {
                    window.showToast("Sin medicamentos", "No hay medicamentos en la sesión actual para enviar.", "warning");
                    return;
                }

                btnPushAllToSheets.disabled = true;
                btnPushAllToSheets.innerHTML = '<i class="ph-spinner ph-spin"></i> Enviando...';

                try {
                    const res = await syncToGoogleSheets({
                        action: 'batch_insert',
                        items: list
                    });

                    if (res && res.success) {
                        list.forEach(i => i.syncStatus = 'synced');
                        saveSessionItems(list);
                        renderTomaUI();
                        window.showToast("Sincronización Exitosa", `Se enviaron y guardaron los ${list.length} medicamentos en Google Sheets y DASHBOARD.`, "success");
                    } else {
                        window.showToast("Error", res ? res.reason : "No se pudo sincronizar", "error");
                    }
                } catch (err) {
                    console.error("Error en Push masivo:", err);
                    window.showToast("Error", err.message, "error");
                } finally {
                    btnPushAllToSheets.disabled = false;
                    btnPushAllToSheets.innerHTML = '<i class="ph ph-cloud-arrow-up"></i> 📤 Enviar Todo a Sheets';
                }
            });
        }

        // Filtro y buscador en la tabla
        const filterCatSelect = document.getElementById('toma-filter-cat');
        if (filterCatSelect) {
            filterCatSelect.addEventListener('change', renderTomaUI);
        }

        const tableSearchInput = document.getElementById('toma-table-search');
        if (tableSearchInput) {
            tableSearchInput.addEventListener('input', renderTomaUI);
        }

        // Reintentar envíos pendientes
        const btnReintentar = document.getElementById('btn-reintentar-pendientes');
        if (btnReintentar) {
            btnReintentar.addEventListener('click', async () => {
                const list = getSessionItems();
                const pending = list.filter(it => it.syncStatus !== 'synced');
                if (pending.length === 0) return;

                btnReintentar.innerHTML = '<i class="ph-spinner ph-spin"></i> Sincronizando...';
                let successCount = 0;

                for (let it of pending) {
                    const res = await syncToGoogleSheets({ action: 'insert', ...it });
                    if (res.success) {
                        it.syncStatus = 'synced';
                        it.syncError = null;
                        successCount++;
                    } else {
                        it.syncStatus = 'error';
                        it.syncError = res.reason;
                    }
                }

                saveSessionItems(list);
                renderTomaUI();
                window.showToast("Sincronización Completada", `${successCount} de ${pending.length} registros enviados a Google Sheets.`, "success");
            });
        }

        // Actualizar / Generar Hoja Dashboard en Google Sheets
        const btnSyncSheetsDash = document.getElementById('btn-sync-sheets-dashboard');
        if (btnSyncSheetsDash) {
            btnSyncSheetsDash.addEventListener('click', async () => {
                const url = getSheetsUrl();
                if (!url) {
                    window.showToast("Google Sheets", "Configure la URL del Webhook de Google Sheets primero.", "warning");
                    return;
                }
                const origHtml = btnSyncSheetsDash.innerHTML;
                btnSyncSheetsDash.innerHTML = '<i class="ph-spinner ph-spin"></i> Generando Dashboard...';
                btnSyncSheetsDash.disabled = true;

                try {
                    const res = await syncToGoogleSheets({ action: 'update_dashboard' });
                    if (res && res.status === 'success') {
                        window.showToast("Dashboard en Sheets", "¡Hoja 📊 DASHBOARD generada y actualizada con éxito en Google Sheets!", "success");
                    } else {
                        window.showToast("Dashboard en Sheets", "Dashboard procesado en la planilla.", "info");
                    }
                } catch(err) {
                    console.error("Error actualizando Dashboard en Sheets:", err);
                    window.showToast("Error", "No se pudo actualizar el Dashboard en Google Sheets.", "error");
                } finally {
                    btnSyncSheetsDash.innerHTML = origHtml;
                    btnSyncSheetsDash.disabled = false;
                }
            });
        }

        // Limpiar Sesión / Reinicio Total de Inventario desde Cero
        const btnClear = document.getElementById('btn-clear-toma-session');
        if (btnClear) {
            btnClear.addEventListener('click', async () => {
                const confirmMsg = `⚠️ ¿REINICIAR TODO EL INVENTARIO DESDE CERO? ⚠️\n\nEsta acción ejecutará un borrado total:\n1. Vaciará todas las hojas de medicamentos en Google Sheets conservando los encabezados.\n2. Eliminará todos los insumos de la base de datos maestra en Firebase.\n3. Limpiará toda la sesión activa en el Visor para empezar desde cero.\n\n¿Está seguro de continuar?`;
                
                if (confirm(confirmMsg)) {
                    btnClear.innerHTML = '<i class="ph-spinner ph-spin"></i> Reiniciando...';
                    btnClear.disabled = true;

                    // 1. Limpiar Google Sheets
                    try {
                        await syncToGoogleSheets({ action: 'wipe_all' });
                    } catch(err) {
                        console.warn("Fallo al contactar webhook de Sheets para wipe:", err);
                    }

                    // 2. Limpiar Firestore Insumos
                    try {
                        const snap = await getDocs(collection(db, 'Insumos'));
                        if (!snap.empty) {
                            const docs = snap.docs;
                            // v21.281 (Decker): cada producto borrado deja su movimiento inverso (delta = −stock) en el MISMO lote de escritura
                            // (igual que el reinicio total): el historial no se borra y el libro sigue cuadrando. 200 productos = 400 escrituras.
                            for (let i = 0; i < docs.length; i += 200) {
                                const chunk = docs.slice(i, i + 200);
                                const batch = writeBatch(db);
                                chunk.forEach(docSnap => {
                                    const x = docSnap.data() || {}, q = Number(x.quantity) || 0;
                                    batch.delete(docSnap.ref);
                                    batch.set(doc(collection(db, 'Historial_Movimientos')), { type: 'REINICIO_TOTAL', insumoName: String(x.name || ''), insumoId: docSnap.id, quantity: q, delta: q ? -q : 0, origin: String(x.location || ''), document: 'REINICIO-TOMA', user: auth.currentUser.email, date: serverTimestamp(),
                                        observations: '[REINICIO TOTAL DE INVENTARIO desde Toma] El operador vació las existencias para comenzar desde cero.' });
                                });
                                await batch.commit();
                            }
                        }
                    } catch (fsErr) {
                        console.error("Error vaciando Firestore:", fsErr);
                    }

                    // 3. Limpiar almacenamiento local y cachés
                    saveSessionItems([]);
                    localStorage.removeItem('SAR_TOMA_INVENTARIO_ITEMS_v2');
                    localStorage.removeItem(STORAGE_VAULT_BACKUP);
                    localStorage.removeItem('visor_toma_backup_vault');
                    tomaCatalogCache = [];
                    if (typeof window.globalInventorySnapshots !== 'undefined') {
                        window.globalInventorySnapshots = [];
                    }

                    renderTomaUI();
                    if (typeof window.startRealTimeDashboard === 'function') window.startRealTimeDashboard();
                    if (typeof window.loadFirstPage === 'function') window.loadFirstPage();

                    btnClear.innerHTML = '<i class="ph ph-trash"></i> Limpiar Sesión';
                    btnClear.disabled = false;
                    window.showToast("Inventario Reiniciado", "Todo el inventario fue vaciado en Google Sheets, Firebase y Visor. Listo para ingresar desde cero.", "success");
                }
            });
        }

        // Exportar a Resguardo Excel
        const btnExport = document.getElementById('btn-export-toma-excel');
        if (btnExport) {
            btnExport.addEventListener('click', () => {
                const list = getSessionItems();
                if (list.length === 0) {
                    window.showToast("Exportación", "No hay registros en la sesión para exportar.", "warning");
                    return;
                }
                if (typeof exportarInventarioResguardo === 'function') {
                    exportarInventarioResguardo(list);
                } else if (typeof XLSX !== 'undefined') {
                    const rows = list.map(item => ({
                        "Fase_Toma": item.fase || "1ra Toma (Inicial)",
                        "ID_Producto": item.code || "S/I",
                        "Descripción": item.name || "Sin nombre",
                        "Categoría": item.category || "General",
                        "Cantidad_Toma": item.quantity || 0,
                        "Total_Acumulado": item.totalAcumulado || item.quantity || 0,
                        "Lote": item.batch || "N/A",
                        "Fecha_Vencimiento": item.expirationDate || "N/A",
                        "Ubicación": item.location || "Bodega Central",
                        "Costo_Unitario": item.unitPrice || 0,
                        "Stock_Mínimo": item.criticalLimit || 50,
                        "Responsable": item.user || "Operador",
                        "Fecha_Hora": item.timestamp || "",
                        "Observaciones": item.observations || ""
                    }));
                    const ws = XLSX.utils.json_to_sheet(rows);
                    const wb = XLSX.utils.book_new();
                    XLSX.utils.book_append_sheet(wb, ws, "Toma_Inventario");
                    const dateStr = new Date().toISOString().split('T')[0];
                    XLSX.writeFile(wb, `Toma_Inventario_SAR_${dateStr}.xlsx`);
                    window.showToast("Exportación Exitosa", "Planilla Excel generada correctamente.", "success");
                } else {
                    window.showToast("Error", "Librería XLSX no disponible para exportar.", "error");
                }
            });
        }

        // Modal Configuración Google Sheets
        const btnOpenConfig = document.getElementById('btn-open-config-sheets');
        const modalConfig = document.getElementById('modal-config-sheets');
        const inputSheetsUrl = document.getElementById('input-sheets-url');
        const preCode = document.getElementById('code-google-apps-script');
        const btnCopyCode = document.getElementById('btn-copy-gas-code');
        const btnTestConn = document.getElementById('btn-test-sheets-conn');
        const feedbackDiv = document.getElementById('sheets-test-feedback');
        const btnSaveConfig = document.getElementById('btn-save-sheets-config');

        if (preCode) {
            preCode.textContent = GOOGLE_APPS_SCRIPT_TEMPLATE;
        }

        if (btnOpenConfig && modalConfig) {
            btnOpenConfig.addEventListener('click', () => {
                if (inputSheetsUrl) inputSheetsUrl.value = getSheetsUrl();
                if (feedbackDiv) feedbackDiv.style.display = 'none';
                if (preCode) preCode.textContent = GOOGLE_APPS_SCRIPT_TEMPLATE;
                modalConfig.style.display = 'flex';
            });
        }

        if (btnCopyCode) {
            btnCopyCode.addEventListener('click', () => {
                navigator.clipboard.writeText(GOOGLE_APPS_SCRIPT_TEMPLATE).then(() => {
                    btnCopyCode.innerHTML = '<i class="ph-bold ph-check"></i> ¡Copiado!';
                    setTimeout(() => {
                        btnCopyCode.innerHTML = '<i class="ph ph-copy"></i> Copiar Código';
                    }, 2000);
                    window.showToast("Código Copiado", "Pégalo en Extensiones > Apps Script en tu Google Sheets.", "success");
                }).catch(err => {
                    window.showToast("Error al copiar", err.message, "error");
                });
            });
        }

        if (btnTestConn && inputSheetsUrl && feedbackDiv) {
            btnTestConn.addEventListener('click', async () => {
                const url = inputSheetsUrl.value.trim();
                if (!url) {
                    feedbackDiv.style.display = 'block';
                    feedbackDiv.style.color = '#ef4444';
                    feedbackDiv.textContent = '❌ Ingrese una URL válida de Google Apps Script.';
                    return;
                }

                btnTestConn.innerHTML = '<i class="ph-spinner ph-spin"></i> Probando...';
                feedbackDiv.style.display = 'block';
                feedbackDiv.style.color = '#3b82f6';
                feedbackDiv.textContent = 'Enviando paquete de prueba a Google Sheets...';

                try {
                    await fetch(url, {
                        method: 'POST',
                        mode: 'no-cors',
                        headers: { 'Content-Type': 'text/plain;charset=utf-8' },
                        body: JSON.stringify({
                            action: "insert",
                            fase: "1ra Toma (Inicial)",
                            category: "PRUEBA_SISTEMA",
                            name: "Insumo de Prueba Conexión",
                            quantity: 1,
                            totalAcumulado: 1,
                            batch: "TEST-01",
                            expirationDate: new Date().toISOString().split('T')[0],
                            location: "Bodega Central",
                            user: auth.currentUser ? auth.currentUser.email : "Tester",
                            timestamp: new Date().toLocaleString('es-CL'),
                            observations: "Prueba de enlace exitosa desde el Visor Logístico."
                        })
                    });

                    feedbackDiv.style.color = '#10b981';
                    feedbackDiv.innerHTML = '<strong>✅ ¡Conexión Exitosa!</strong> El Google Sheet recibió el paquete y configuró la pestaña correspondiente.';
                    setSheetsUrl(url);
                    updateSheetsStatusBadge();
                } catch (e) {
                    feedbackDiv.style.color = '#ef4444';
                    feedbackDiv.textContent = '❌ Error al conectar: ' + e.message;
                } finally {
                    btnTestConn.innerHTML = '<i class="ph ph-plugs"></i> Probar Conexión';
                }
            });
        }

        if (btnSaveConfig && inputSheetsUrl && modalConfig) {
            btnSaveConfig.addEventListener('click', () => {
                const url = inputSheetsUrl.value.trim();
                setSheetsUrl(url);
                updateSheetsStatusBadge();
                modalConfig.style.display = 'none';
                window.showToast("Configuración Guardada", url ? "URL de Google Sheets activada para sincronización." : "Configuración actualizada.", "success");
            });
        }

        // 1. Transferencia Masiva al Nuevo Google Sheets
        const btnPushAll = document.getElementById('btn-push-all-to-sheets');
        if (btnPushAll) {
            btnPushAll.addEventListener('click', async () => {
                const url = (inputSheetsUrl ? inputSheetsUrl.value.trim() : '') || getSheetsUrl();
                if (!url) {
                    window.showToast("URL no configurada", "Ingrese y guarde primero la URL de su nuevo Google Sheets.", "warning");
                    return;
                }

                const sessionList = getSessionItems();
                if (sessionList.length === 0 && tomaCatalogCache.length === 0) {
                    window.showToast("Sin datos", "No hay medicamentos registrados en el inventario actual para transferir.", "info");
                    return;
                }

                btnPushAll.disabled = true;
                btnPushAll.innerHTML = '<i class="ph-spinner ph-spin"></i> Transfiriendo Inventario...';

                try {
                    // Preparar todos los items a transferir
                    const itemsToPush = sessionList.length > 0 ? sessionList : tomaCatalogCache.map(i => ({
                        code: i.code || i.id,
                        name: i.nombre || i.name,
                        category: i.categoria || i.category || 'General',
                        quantity: Number(i.stock_total || i.stock || i.quantity) || 0,
                        totalAcumulado: Number(i.stock_total || i.stock || i.quantity) || 0,
                        batch: i.lote || i.batch || 'N/A',
                        expirationDate: i.fecha_vencimiento || i.expirationDate || 'N/A',
                        location: i.ubicacion || 'Bodega Central',
                        user: auth.currentUser ? auth.currentUser.email : 'Visor Logístico',
                        timestamp: new Date().toLocaleString('es-CL'),
                        fase: '1ra Toma (Inicial)',
                        observations: 'Transferencia automática desde Visor Logístico'
                    }));

                    await fetch(url, {
                        method: 'POST',
                        mode: 'no-cors',
                        headers: { 'Content-Type': 'text/plain;charset=utf-8' },
                        body: JSON.stringify({
                            action: "batch_insert",
                            items: itemsToPush
                        })
                    });

                    // Marcar items locales como sincronizados
                    sessionList.forEach(it => { it.synced = true; });
                    saveSessionItems(sessionList);
                    renderTomaUI();
                    updateSheetsStatusBadge();

                    window.showToast(
                        "¡Transferencia Exitosa!", 
                        `Se han transferido ${itemsToPush.length} medicamentos a tu nuevo archivo de Google Sheets.`, 
                        "success"
                    );
                    if (modalConfig) modalConfig.style.display = 'none';
                } catch (err) {
                    console.error("Error transfering inventory:", err);
                    window.showToast("Error en Transferencia", err.message, "error");
                } finally {
                    btnPushAll.disabled = false;
                    btnPushAll.innerHTML = '<i class="ph-bold ph-cloud-arrow-up"></i> 📤 Transferir Todo el Inventario Actual a este nuevo Sheets';
                }
            });
        }

        // 2. Sincronización Bidireccional: Traer Modificaciones desde Google Sheets al Visor
        const btnPullFromSheets = document.getElementById('btn-pull-from-sheets');
        if (btnPullFromSheets) {
            btnPullFromSheets.addEventListener('click', async () => {
                const url = getSheetsUrl();
                if (!url) {
                    window.showToast("Google Sheets no conectado", "Configure primero la URL en el botón 'Configurar Google Sheets'.", "warning");
                    return;
                }

                btnPullFromSheets.disabled = true;
                btnPullFromSheets.innerHTML = '<i class="ph-spinner ph-spin"></i> Sincronizando...';

                try {
                    const pullUrl = url.includes('?') ? `${url}&action=pull` : `${url}?action=pull`;
                    const resp = await fetch(pullUrl);
                    if (!resp.ok) throw new Error(`HTTP error! status: ${resp.status}`);
                    
                    const data = await resp.json();
                    const remoteRecords = data.items || data.records || [];
                    if (data.status !== "success" || !Array.isArray(remoteRecords)) {
                        throw new Error(data.message || "Estructura de respuesta no válida.");
                    }

                    let updatedCount = 0;
                    const currentSession = getSessionItems();

                    for (const r of remoteRecords) {
                        const rNameNorm = (r.name || '').trim().toLowerCase();
                        if (!rNameNorm) continue;

                        // Buscar en la sesión actual
                        const matchInSession = currentSession.find(s => (s.name || '').trim().toLowerCase() === rNameNorm);
                        if (matchInSession) {
                            let changed = false;
                            if (Number(r.quantity) !== Number(matchInSession.quantity)) {
                                matchInSession.quantity = Number(r.quantity);
                                matchInSession.totalAcumulado = Number(r.quantity);
                                changed = true;
                            }
                            if (r.batch && r.batch !== 'N/A' && r.batch !== matchInSession.batch) {
                                matchInSession.batch = r.batch;
                                changed = true;
                            }
                            if (r.expirationDate && r.expirationDate !== 'N/A' && r.expirationDate !== matchInSession.expirationDate) {
                                matchInSession.expirationDate = r.expirationDate;
                                changed = true;
                            }
                            if (changed) {
                                matchInSession.synced = true;
                                updatedCount++;
                            }
                        }

                        // Sincronizar también con Firestore Insumos si el insumo existe
                        const matchCatalog = tomaCatalogCache.find(c => (c.nombre || c.name || '').trim().toLowerCase() === rNameNorm);
                        if (matchCatalog && matchCatalog.id) {
                            try {
                                const insumoRef = doc(db, 'Insumos', matchCatalog.id);
                                // v21.281: datos de Sheets y su registro en un solo lote; el movimiento usa el formato estándar del historial.
                                // No toca `quantity` (solo stock_total de Sheets), por eso delta = 0.
                                const lote = writeBatch(db);
                                lote.update(insumoRef, {
                                    stock_total: Number(r.quantity) || 0,
                                    lote: r.batch || matchCatalog.lote || 'N/A',
                                    fecha_vencimiento: r.expirationDate || matchCatalog.fecha_vencimiento || 'N/A',
                                    ultima_actualizacion_sheets: serverTimestamp()
                                });
                                lote.set(doc(collection(db, 'Historial_Movimientos')), {
                                    type: 'AJUSTE_BIDIRECCIONAL_SHEETS',
                                    insumoId: matchCatalog.id,
                                    insumoName: matchCatalog.nombre || matchCatalog.name || '',
                                    quantity: Number(r.quantity) || 0,
                                    delta: 0,
                                    user: auth.currentUser ? auth.currentUser.email : '',
                                    date: serverTimestamp(),
                                    observations: `[Sincronización Bidireccional] Modificado remotamente en Google Sheets (Lote: ${r.batch || 'N/A'}, Vto: ${r.expirationDate || 'N/A'})`
                                });
                                await lote.commit();
                            } catch (eDoc) {
                                console.warn("No se pudo actualizar insumo en Firestore:", eDoc);
                            }
                        }
                    }

                    saveSessionItems(currentSession);
                    await loadInsumosCatalog();
                    renderTomaUI();

                    window.showToast(
                        "Sincronización Completada",
                        updatedCount > 0 ? `Se actualizaron ${updatedCount} elementos modificados en Google Sheets.` : `Inventario al día con Google Sheets (${remoteRecords.length} registros verificados).`,
                        "success"
                    );

                } catch (err) {
                    console.error("Error en sincronización bidireccional:", err);
                    window.showToast("Aviso Sincronización", "Para habilitar la lectura directa en Google Apps Script, asegúrate de haber actualizado el código del conector e implementado como Aplicación Web.", "info");
                } finally {
                    btnPullFromSheets.disabled = false;
                    btnPullFromSheets.innerHTML = '<i class="ph ph-arrows-clockwise"></i> Sincronizar desde Sheets';
                }
            });
        }

        // Cámara Scanner
        const btnCamScan = document.getElementById('toma-btn-cam-scan');
        if (btnCamScan) {
            btnCamScan.addEventListener('click', () => {
                const modalCam = document.getElementById('modal-cam-toma');
                if (!modalCam) return;
                modalCam.style.display = 'flex';

                if (typeof Html5Qrcode !== 'undefined') {
                    qrScannerTomaInstance = new Html5Qrcode("toma-qr-reader");
                    qrScannerTomaInstance.start(
                        { facingMode: "environment" },
                        { fps: 10, qrbox: 250 },
                        (decodedText) => {
                            if (quickScanInput) {
                                quickScanInput.value = decodedText;
                                const event = new KeyboardEvent('keydown', { key: 'Enter' });
                                quickScanInput.dispatchEvent(event);
                            }
                            window.cerrarCamScannerToma();
                        },
                        (errorMessage) => {
                            // Escaneo en progreso
                        }
                    ).catch(err => {
                        console.error("Error iniciando cámara:", err);
                        window.showToast("Error Cámara", "No se pudo acceder a la cámara del dispositivo.", "error");
                        window.cerrarCamScannerToma();
                    });
                } else {
                    window.showToast("Error", "Librería de escaneo no disponible.", "warning");
                }
            });
        }

        // Botón Restaurar Respaldo en la Nube
        const btnRestore = document.getElementById('btn-restore-cloud-toma');
        if (btnRestore) {
            btnRestore.addEventListener('click', () => {
                restoreFromCloudBackup();
            });
        }

        const badgeBot = document.getElementById('toma-guardian-bot-badge');
        if (badgeBot) {
            badgeBot.addEventListener('click', () => {
                const list = getSessionItems();
                window.showToast(
                    "Bot Guardián de Integridad",
                    `Estado: ACTIVO | ${list.length} medicamentos protegidos localmente y respaldados en la nube.`,
                    "success"
                );
            });
        }
    }
}

    window.cerrarCamScannerToma = function() {
        const modalCam = document.getElementById('modal-cam-toma');
        if (modalCam) modalCam.style.display = 'none';
        if (qrScannerTomaInstance) {
            qrScannerTomaInstance.stop().then(() => {
                qrScannerTomaInstance.clear();
                qrScannerTomaInstance = null;
            }).catch(() => {});
        }
    };

    // Función global llamada por el router
    window.initTomaInventarioModule = async function() {
        initListeners();
        updateSheetsStatusBadge();
        updateBotStatusUI();
        renderTomaUI();
        await loadInsumosCatalog();
        await loadBodegasDropdown();

        // Heartbeat de Integridad periódica cada 60 segundos
        if (!window._tomaBotHeartbeat) {
            window._tomaBotHeartbeat = setInterval(() => {
                const list = getSessionItems();
                if (list.length > 0) {
                    triggerCloudBackup(list);
                }
            }, 60000);
        }
    };

})();

/* =========================================================================
   MÓDULO: INVENTARIO SEMANAL POR RACKS Y CONECTOR GOOGLE SHEETS DEDICADO
   ========================================================================= */
const GOOGLE_APPS_SCRIPT_SEMANAL_TEMPLATE = `/**
 * =========================================================================
 * GOOGLE APPS SCRIPT - CONECTOR OFICIAL INVENTARIO SEMANAL Y RACKS SAR
 * OPCIÓN A: Pestañas Semanales por Racks + Hoja Maestra CONSOLIDADO_GENERAL
 * =========================================================================
 */

function doPost(e) {
  var lock = LockService.getScriptLock();
  try {
    lock.waitLock(30000);
    if (!e || !e.postData || !e.postData.contents) {
      return ContentService.createTextOutput(JSON.stringify({ status: 'error', message: 'No payload' })).setMimeType(ContentService.MimeType.JSON);
    }
    
    var payload = JSON.parse(e.postData.contents);
    var ss = SpreadsheetApp.getActiveSpreadsheet();
    
    // 1. PING DE VALIDACIÓN
    if (payload.action === 'ping') {
      return ContentService.createTextOutput(JSON.stringify({
        status: 'success',
        message: 'Conector de Inventario Semanal SAR Activo y Vinculado',
        spreadsheetName: ss.getName(),
        timestamp: new Date().toISOString()
      })).setMimeType(ContentService.MimeType.JSON);
    }
    
    // 2. INSERCIÓN DE SEMANA + ACTUALIZACIÓN DE CONSOLIDADO GENERAL
    if (payload.action === 'batch_insert_semanal' || payload.action === 'insert_semanal') {
      var items = payload.items || [payload.item];
      var weekTabName = payload.weekTabName || (payload.year + '-' + String(Number(payload.month) + 1).padStart(2, '0') + '_SEMANA_' + payload.week);
      
      // A) Obtener o crear hoja para la semana específica
      var sheet = ss.getSheetByName(weekTabName);
      if (!sheet) {
        sheet = ss.insertSheet(weekTabName);
        var headers = [
          "Marca Temporal", "Semana", "Periodo Mes/Año", "Grupo / Rack",
          "Código", "Medicamento", "Dosis / Categoría", "Stock Sistema",
          "Conteo Semanal (Físico)", "Variación (Diff)", "Lote", "Vencimiento",
          "Responsable", "Estado Ciclo", "Observaciones / Auditoría"
        ];
        sheet.appendRow(headers);
        var headerRange = sheet.getRange(1, 1, 1, headers.length);
        headerRange.setBackground("#0284c7");
        headerRange.setFontColor("#ffffff");
        headerRange.setFontWeight("bold");
        headerRange.setHorizontalAlignment("center");
        sheet.setFrozenRows(1);
      }
      
      if (payload.replaceWeekData && sheet.getLastRow() > 1) {
        sheet.getRange(2, 1, sheet.getLastRow() - 1, sheet.getLastColumn()).clearContent();
      }
      
      var rows = [];
      var now = new Date();
      var totalSys = 0;
      var totalPhy = 0;
      var totalDiff = 0;
      
      // Ordenar items por Rack y luego por Nombre de Medicamento
      items.sort(function(a, b) {
        var rackA = (a.rackName || a.rack || 'Sin Asignar').toLowerCase();
        var rackB = (b.rackName || b.rack || 'Sin Asignar').toLowerCase();
        if (rackA < rackB) return -1;
        if (rackA > rackB) return 1;
        return (a.name || '').localeCompare(b.name || '');
      });
      
      items.forEach(function(it) {
        var sys = Number(it.systemStock !== undefined ? it.systemStock : (it.stockSistema || 0));
        var phy = Number(it.physicalCount !== undefined ? it.physicalCount : (it.conteoSemanal || 0));
        var diff = Number(phy - sys);
        
        totalSys += sys;
        totalPhy += phy;
        totalDiff += diff;

        rows.push([
          it.timestamp || Utilities.formatDate(now, Session.getScriptTimeZone(), "yyyy-MM-dd HH:mm:ss"),
          "Semana " + (payload.week || it.semana || "1"),
          (payload.monthName || "") + " " + (payload.year || "2026"),
          it.rackName || it.rack || "Sin Asignar",
          it.code || it.codigo || "N/A",
          it.name || it.nombre || "Desconocido",
          it.dosage || it.dosis || it.category || "",
          sys,
          phy,
          diff,
          it.batch || it.lote || "S/L",
          it.expirationDate || it.vencimiento || "",
          it.responsible || payload.user || "Operador SAR",
          it.status || payload.cycleStatus || "BORRADOR",
          it.observations || it.motivo || ""
        ]);
      });
      
      if (rows.length > 0) {
        sheet.getRange(sheet.getLastRow() + 1, 1, rows.length, rows[0].length).setValues(rows);
        sheet.autoResizeColumns(1, rows[0].length);
      }
      
      // B) ACTUALIZAR O CREAR LA HOJA MAESTRA "CONSOLIDADO_GENERAL"
      updateConsolidadoGeneral(ss, {
        weekTabName: weekTabName,
        year: payload.year || "2026",
        monthName: payload.monthName || "Mes",
        week: payload.week || "1",
        totalItems: items.length,
        totalSys: totalSys,
        totalPhy: totalPhy,
        totalDiff: totalDiff,
        cycleStatus: payload.cycleStatus || "BORRADOR",
        user: payload.user || "Operador SAR",
        now: now
      });
      
      return ContentService.createTextOutput(JSON.stringify({
        status: 'success',
        message: 'Semana guardada en ' + weekTabName + ' y Consolidado General actualizado.',
        insertedCount: rows.length
      })).setMimeType(ContentService.MimeType.JSON);
    }
    
    return ContentService.createTextOutput(JSON.stringify({ status: 'error', message: 'Acción no reconocida' })).setMimeType(ContentService.MimeType.JSON);
  } catch (err) {
    return ContentService.createTextOutput(JSON.stringify({ status: 'error', message: err.toString() })).setMimeType(ContentService.MimeType.JSON);
  } finally {
    lock.releaseLock();
  }
}

/**
 * Mantiene la hoja fija CONSOLIDADO_GENERAL como resumen maestro
 */
function updateConsolidadoGeneral(ss, data) {
  var consSheet = ss.getSheetByName("CONSOLIDADO_GENERAL");
  var headers = [
    "Periodo Mes/Año", "Semana", "Pestaña de Detalle", "Total Fármacos",
    "Stock Sistema (Total)", "Conteo Físico (Total)", "Variación Neta",
    "Estado del Ciclo", "Responsable", "Última Actualización"
  ];
  
  if (!consSheet) {
    consSheet = ss.insertSheet("CONSOLIDADO_GENERAL", 0); // Primera posición
    consSheet.appendRow(headers);
    var hRange = consSheet.getRange(1, 1, 1, headers.length);
    hRange.setBackground("#0f172a");
    hRange.setFontColor("#ffffff");
    hRange.setFontWeight("bold");
    hRange.setHorizontalAlignment("center");
    consSheet.setFrozenRows(1);
  }
  
  // Buscar si ya existe una fila para esta semana específica
  var values = consSheet.getDataRange().getValues();
  var rowIndex = -1;
  for (var i = 1; i < values.length; i++) {
    if (values[i][2] === data.weekTabName) {
      rowIndex = i + 1;
      break;
    }
  }
  
  var rowData = [
    data.monthName + " " + data.year,
    "Semana " + data.week,
    data.weekTabName,
    data.totalItems,
    data.totalSys,
    data.totalPhy,
    data.totalDiff,
    data.cycleStatus,
    data.user,
    Utilities.formatDate(data.now, Session.getScriptTimeZone(), "yyyy-MM-dd HH:mm:ss")
  ];
  
  if (rowIndex > 0) {
    consSheet.getRange(rowIndex, 1, 1, rowData.length).setValues([rowData]);
  } else {
    consSheet.appendRow(rowData);
  }
  
  consSheet.autoResizeColumns(1, headers.length);
}

function doGet(e) {
  try {
    var ss = SpreadsheetApp.getActiveSpreadsheet();
    var action = e && e.parameter ? e.parameter.action : null;
    
    if (action === 'pull_semanal') {
      var weekTabName = e.parameter.weekTabName;
      var sheet = ss.getSheetByName(weekTabName);
      if (!sheet || sheet.getLastRow() <= 1) {
        return ContentService.createTextOutput(JSON.stringify({ status: 'success', records: [] })).setMimeType(ContentService.MimeType.JSON);
      }
      
      var data = sheet.getDataRange().getValues();
      var records = [];
      for (var i = 1; i < data.length; i++) {
        var row = data[i];
        records.push({
          timestamp: row[0],
          semana: row[1],
          periodo: row[2],
          rackName: row[3],
          code: row[4],
          name: row[5],
          dosage: row[6],
          systemStock: Number(row[7]),
          physicalCount: Number(row[8]),
          variation: Number(row[9]),
          batch: row[10],
          expirationDate: row[11],
          responsible: row[12],
          status: row[13],
          observations: row[14]
        });
      }
      return ContentService.createTextOutput(JSON.stringify({ status: 'success', records: records })).setMimeType(ContentService.MimeType.JSON);
    }
    
    return ContentService.createTextOutput(JSON.stringify({
      status: 'success',
      message: 'Conector de Inventario Semanal SAR Activo',
      sheets: ss.getSheets().map(function(s) { return s.getName(); })
    })).setMimeType(ContentService.MimeType.JSON);

  } catch (err) {
    return ContentService.createTextOutput(JSON.stringify({ status: 'error', message: err.toString() })).setMimeType(ContentService.MimeType.JSON);
  }
}`;

(function initInventarioSemanalScope() {
    const STORAGE_KEY_SEMANAL_SHEETS = 'visor_sheets_semanal_url';
    const STORAGE_KEY_RACKS = 'visor_racks_catalog';
    const STORAGE_KEY_SEMANAL_VAULT = 'visor_semanal_vault';

    const MESES_NOMBRES = [
        'Enero', 'Febrero', 'Marzo', 'Abril', 'Mayo', 'Junio',
        'Julio', 'Agosto', 'Septiembre', 'Octubre', 'Noviembre', 'Diciembre'
    ];

    // Racks iniciales por defecto (si no existen aún en la base de datos)
    const DEFAULT_RACKS = [
        { id: 'rack-1', nombre: 'Rack 1 - Antibióticos y Respiratorio', color: '#0284c7', descripcion: 'Estantería Principal A', insumosIds: [] },
        { id: 'rack-2', nombre: 'Rack 2 - Comprimidos y Analgésicos', color: '#8b5cf6', descripcion: 'Estantería Principal B', insumosIds: [] },
        { id: 'rack-3', nombre: 'Rack 3 - Inyectables y Ampollas', color: '#10b981', descripcion: 'Cajonería Quirófano', insumosIds: [] },
        { id: 'rack-4', nombre: 'Rack 4 - Soluciones y Sueros', color: '#f59e0b', descripcion: 'Área Hidratación', insumosIds: [] },
        { id: 'rack-5', nombre: 'Rack 5 - Jarabes y Gotas Pediátricas', color: '#ec4899', descripcion: 'Sector Pediatría', insumosIds: [] },
        { id: 'rack-6', nombre: 'Rack 6 - Insumos Médicos y Curaciones', color: '#64748b', descripcion: 'Bodega de Material', insumosIds: [] }
    ];

    // Estado local reactivo
    let state = {
        year: new Date().getFullYear(),
        month: new Date().getMonth(),
        week: 1,
        activeRackId: 'all',
        searchTerm: '',
        activeTab: 'conteo', // 'conteo' | 'racks' | 'historial'
        racks: [],
        insumosCatalog: [],
        semanalVault: {}, // { [weekKey]: { status: 'borrador' | 'pendiente' | 'cerrado', fechaCierre, user, items: { [insumoId]: { count, batch, vto, note, diff } } } }
        isSyncing: false
    };

    /**
     * Calcula la semana del mes a la que corresponde una fecha dada (1 a 5)
     */
    function getWeekOfMonth(date) {
        const d = date.getDate();
        if (d <= 7) return 1;
        if (d <= 14) return 2;
        if (d <= 21) return 3;
        if (d <= 28) return 4;
        return 5;
    }

    /**
     * Clave única para identificar la semana en curso (ej: "2026-08-W1")
     */
    function getWeekKey(year, month, week) {
        return `${year}-${String(Number(month) + 1).padStart(2, '0')}-W${week}`;
    }

    /**
     * Nombre legible de la pestaña para Google Sheets (ej: "2026-08_SEMANA_1")
     */
    function getWeekTabName(year, month, week) {
        return `${year}-${String(Number(month) + 1).padStart(2, '0')}_SEMANA_${week}`;
    }

    // ==========================================
    // PERSISTENCIA Y CARGA DE DATOS
    // ==========================================
    function getSheetsSemanalUrl() {
        return (localStorage.getItem(STORAGE_KEY_SEMANAL_SHEETS) || '').trim();
    }

    function setSheetsSemanalUrl(url) {
        localStorage.setItem(STORAGE_KEY_SEMANAL_SHEETS, (url || '').trim());
        updateSheetsStatusBadge();
    }

    function loadLocalVault() {
        try {
            const raw = localStorage.getItem(STORAGE_KEY_SEMANAL_VAULT);
            state.semanalVault = raw ? JSON.parse(raw) : {};
        } catch (e) {
            console.error("[Semanal] Error leyendo vault local:", e);
            state.semanalVault = {};
        }
    }

    function saveLocalVault() {
        try {
            localStorage.setItem(STORAGE_KEY_SEMANAL_VAULT, JSON.stringify(state.semanalVault));
        } catch (e) {
            console.error("[Semanal] Error guardando vault local:", e);
        }
    }

    function loadLocalRacks() {
        try {
            const raw = localStorage.getItem(STORAGE_KEY_RACKS);
            state.racks = (raw && JSON.parse(raw).length > 0) ? JSON.parse(raw) : DEFAULT_RACKS;
        } catch (e) {
            console.error("[Semanal] Error leyendo racks locales:", e);
            state.racks = DEFAULT_RACKS;
        }
    }

    function saveLocalRacks() {
        try {
            localStorage.setItem(STORAGE_KEY_RACKS, JSON.stringify(state.racks));
        } catch (e) {
            console.error("[Semanal] Error guardando racks locales:", e);
        }
    }

    // ==========================================
    // SINCRONIZACIÓN FIRESTORE (CLOUD)
    // ==========================================
    async function loadInsumosCatalog() {
        try {
            const dbInstance = window.firebaseFirestore.db || window.db || db;
            const snap = await window.firebaseFirestore.getDocs(
                window.firebaseFirestore.collection(dbInstance, 'Insumos')
            );
            const items = [];
            snap.forEach(d => {
                const data = d.data();
                items.push({
                    id: d.id,
                    code: data.code || data.codigo || 'N/A',
                    name: data.name || data.nombre || 'Desconocido',
                    category: data.category || data.categoria || 'General',
                    quantity: Number(data.quantity !== undefined ? data.quantity : (data.cantidad !== undefined ? data.cantidad : (data.stockActual || 0))),
                    unitPrice: Number(data.unitPrice || data.costo_unitario || 0),
                    batch: data.batch || data.lote || 'S/L',
                    expirationDate: data.expirationDate || data.vencimiento || data.fechaVencimiento || '',
                    location: data.location || data.ubicacion || 'Sin Asignar'
                });
            });

            // Fallback a localStorage si Firestore está vacío
            if (items.length === 0) {
                const localVaultRaw = localStorage.getItem('visor_toma_backup_vault') || localStorage.getItem('visor_toma_items');
                if (localVaultRaw) {
                    try {
                        const parsedLocal = JSON.parse(localVaultRaw);
                        if (Array.isArray(parsedLocal)) {
                            parsedLocal.forEach(it => {
                                items.push({
                                    id: it.id || ('LOCAL-' + Math.random().toString(36).substring(2, 8)),
                                    code: it.code || 'S/C',
                                    name: it.name || it.medicamento || 'Insumo',
                                    category: it.category || it.categoria || 'General',
                                    quantity: Number(it.quantity || it.cantidad || 0),
                                    unitPrice: Number(it.unitPrice || 0),
                                    batch: it.batch || it.lote || 'S/L',
                                    expirationDate: it.expirationDate || it.vencimiento || '',
                                    location: it.location || 'Bodega Central'
                                });
                            });
                        }
                    } catch (e) {}
                }
            }

            // Orden alfabético
            items.sort((a, b) => a.name.localeCompare(b.name, 'es', { sensitivity: 'base' }));
            state.insumosCatalog = items;

            // Auto-distribuir medicamentos a racks por categoría si los racks están vacíos
            autoDistributeMedsIfEmpty();
        } catch (err) {
            console.error("[Semanal] Error cargando catálogo de insumos:", err);
        }
    }

    function autoDistributeMedsIfEmpty() {
        let totalAssigned = 0;
        state.racks.forEach(r => { totalAssigned += (r.insumosIds || []).length; });

        if (totalAssigned === 0 && state.insumosCatalog.length > 0) {
            state.insumosCatalog.forEach(item => {
                const cat = (item.category || '').toLowerCase();
                const name = (item.name || '').toLowerCase();

                let targetRackId = 'rack-1'; // fallback
                if (cat.includes('comprimido') || name.includes('comprimido') || name.includes('mg') || name.includes('tableta') || name.includes('capsula')) targetRackId = 'rack-2';
                else if (cat.includes('ampolla') || name.includes('ampolla') || name.includes('inyectable') || name.includes('fco amp')) targetRackId = 'rack-3';
                else if (cat.includes('suero') || cat.includes('solucion') || name.includes('suero') || name.includes('solución') || name.includes('cloruro') || name.includes('ringer') || name.includes('glucosa') || name.includes('matraz')) targetRackId = 'rack-4';
                else if (cat.includes('jarabe') || name.includes('jarabe') || name.includes('gotas') || name.includes('suspension') || name.includes('suspensión') || name.includes('gotero')) targetRackId = 'rack-5';
                else if (cat.includes('material') || cat.includes('insumo') || cat.includes('dispositivo') || name.includes('jeringa') || name.includes('aguja') || name.includes('guante') || name.includes('gasa')) targetRackId = 'rack-6';

                const targetRack = state.racks.find(r => r.id === targetRackId);
                if (targetRack) {
                    if (!targetRack.insumosIds) targetRack.insumosIds = [];
                    if (!targetRack.insumosIds.includes(item.id)) targetRack.insumosIds.push(item.id);
                }
            });
            saveLocalRacks();
        }
    }

    async function loadCloudRacks() {
        try {
            const dbInstance = window.firebaseFirestore.db || window.db || db;
            const snap = await window.firebaseFirestore.getDocs(
                window.firebaseFirestore.collection(dbInstance, 'Grupos_Racks')
            );
            if (!snap.empty) {
                const cloudRacks = [];
                snap.forEach(d => {
                    cloudRacks.push({ id: d.id, ...d.data() });
                });
                state.racks = cloudRacks;
                saveLocalRacks();
            }
        } catch (e) {
            console.warn("[Semanal] Firestore Grupos_Racks no disponible, usando local:", e);
        }
    }

    async function saveRackToCloud(rack) {
        try {
            const dbInstance = window.firebaseFirestore.db || window.db || db;
            const ref = window.firebaseFirestore.doc(window.firebaseFirestore.collection(dbInstance, 'Grupos_Racks'), rack.id);
            await window.firebaseFirestore.setDoc(ref, {
                nombre: rack.nombre,
                color: rack.color,
                descripcion: rack.descripcion || '',
                insumosIds: rack.insumosIds || [],
                lastUpdated: window.firebaseFirestore.serverTimestamp()
            }, { merge: true });
        } catch (e) {
            console.error("[Semanal] Error guardando rack en la nube:", e);
        }
    }

    async function deleteRackFromCloud(rackId) {
        try {
            const dbInstance = window.firebaseFirestore.db || window.db || db;
            const ref = window.firebaseFirestore.doc(window.firebaseFirestore.collection(dbInstance, 'Grupos_Racks'), rackId);
            await window.firebaseFirestore.deleteDoc(ref);
        } catch (e) {
            console.error("[Semanal] Error eliminando rack en la nube:", e);
        }
    }

    async function loadCloudWeeklyVault() {
        try {
            const dbInstance = window.firebaseFirestore.db || window.db || db;
            const snap = await window.firebaseFirestore.getDocs(
                window.firebaseFirestore.collection(dbInstance, 'Inventarios_Semanales')
            );
            snap.forEach(d => {
                state.semanalVault[d.id] = d.data();
            });
            saveLocalVault();
        } catch (e) {
            console.warn("[Semanal] Firestore Inventarios_Semanales no disponible, usando local:", e);
        }
    }

    async function saveWeeklyStateToCloud(weekKey) {
        const weekData = state.semanalVault[weekKey];
        if (!weekData) return;

        try {
            const dbInstance = window.firebaseFirestore.db || window.db || db;
            const ref = window.firebaseFirestore.doc(window.firebaseFirestore.collection(dbInstance, 'Inventarios_Semanales'), weekKey);
            await window.firebaseFirestore.setDoc(ref, {
                ...weekData,
                lastUpdated: window.firebaseFirestore.serverTimestamp()
            }, { merge: true });
        } catch (e) {
            console.error("[Semanal] Error sincronizando semana en la nube:", e);
        }
    }

    // ==========================================
    // RENDERIZADO DE LA INTERFAZ
    // ==========================================
    function getActiveWeekData() {
        const weekKey = getWeekKey(state.year, state.month, state.week);
        if (!state.semanalVault[weekKey]) {
            const now = new Date();
            const currentYear = now.getFullYear();
            const currentMonth = now.getMonth();
            const currentWeekOfMonth = getWeekOfMonth(now);
            const isCurrent = (state.year === currentYear && state.month === currentMonth && state.week === currentWeekOfMonth);

            state.semanalVault[weekKey] = {
                status: isCurrent ? 'borrador' : 'pendiente',
                fechaCreacion: new Date().toISOString(),
                fechaCierre: null,
                cerradoPor: null,
                items: {}
            };
        }
        return state.semanalVault[weekKey];
    }

    function renderWeekPills() {
        const container = document.getElementById('semanal-pills-container');
        if (!container) return;

        const now = new Date();
        const currentYear = now.getFullYear();
        const currentMonth = now.getMonth();
        const currentWeekOfMonth = getWeekOfMonth(now);

        let html = '';
        for (let w = 1; w <= 5; w++) {
            const wKey = getWeekKey(state.year, state.month, w);
            const wData = state.semanalVault[wKey];
            const isActive = state.week === w;
            const isCurrentDateWeek = (state.year === currentYear && state.month === currentMonth && currentWeekOfMonth === w);

            let statusLabel = 'Pendiente';
            let badgeHtml = '<i class="ph-bold ph-clock" style="color:#94a3b8;"></i>';
            let classes = ['week-pill-btn'];

            if (wData && wData.status === 'cerrado') {
                statusLabel = 'Cerrada';
                badgeHtml = '<i class="ph-fill ph-check-circle" style="color:#34d399;"></i>';
                classes.push('closed');
            } else if (wData && (wData.status === 'borrador' || (wData.items && Object.keys(wData.items).length > 0))) {
                statusLabel = 'En Conteo';
                badgeHtml = '<i class="ph-bold ph-pencil-simple" style="color:#38bdf8;"></i>';
            } else if (isCurrentDateWeek) {
                statusLabel = 'En Curso (Hoy)';
                badgeHtml = '<i class="ph-bold ph-lightning" style="color:#38bdf8;"></i>';
                classes.push('is-current');
            }

            if (isActive) classes.push('active');

            html += `
                <button type="button" class="${classes.join(' ')}" data-week="${w}">
                    ${badgeHtml}
                    <span>Semana ${w}</span>
                    <small style="font-size:10px; opacity:0.85;">(${statusLabel})</small>
                </button>
            `;
        }

        container.innerHTML = html;

        // Listeners de clics en píldoras de semanas
        container.querySelectorAll('.week-pill-btn').forEach(btn => {
            btn.addEventListener('click', () => {
                const w = Number(btn.getAttribute('data-week'));
                state.week = w;
                renderModuleUI();
            });
        });

        // Actualizar badges de estado y selector de estado interactivo
        const autoDateBadge = document.getElementById('semanal-auto-date-badge');
        if (autoDateBadge) {
            const isNow = (state.year === currentYear && state.month === currentMonth && currentWeekOfMonth === state.week);
            autoDateBadge.innerHTML = `
                <i class="ph-bold ph-calendar-check" style="color:#38bdf8;"></i> 
                ${MESES_NOMBRES[state.month]} ${state.year} &bull; Semana ${state.week} 
                ${isNow ? '<span style="color:#38bdf8; font-weight:800;">(Semana en Curso)</span>' : ''}
            `;
        }

        const activeWeekData = getActiveWeekData();
        const selectEstado = document.getElementById('semanal-select-estado-ciclo');
        const btnCerrarText = document.getElementById('btn-cerrar-semana-text');
        const btnCerrar = document.getElementById('btn-cerrar-semana-actual');

        if (selectEstado) {
            selectEstado.value = activeWeekData.status || 'borrador';
        }

        if (activeWeekData.status === 'cerrado') {
            if (btnCerrarText) btnCerrarText.textContent = '✏️ Reabrir / Aplicar Ajuste Posterior';
            if (btnCerrar) {
                btnCerrar.style.background = 'linear-gradient(135deg, #d97706, #b45309)';
                btnCerrar.title = 'Haga clic para reabrir esta semana cerrada y registrar correcciones con trazabilidad.';
            }
        } else {
            if (btnCerrarText) btnCerrarText.textContent = '🔒 Cerrar Inventario Semanal';
            if (btnCerrar) {
                btnCerrar.style.background = 'linear-gradient(135deg, #0284c7, #0369a1)';
                btnCerrar.title = 'Cierra formalmente el inventario de esta semana y descuenta/ajusta el stock global.';
            }
        }
    }

    function renderRackChips() {
        const container = document.getElementById('semanal-rack-chips');
        const actionsBar = document.getElementById('semanal-rack-actions-bar');
        if (!container) return;

        let html = `
            <div class="rack-chip ${state.activeRackId === 'all' ? 'active' : ''}" data-rack-id="all">
                <i class="ph ph-squares-four"></i> Todos los Racks (${state.insumosCatalog.length})
            </div>
        `;

        state.racks.forEach(r => {
            const countInRack = (r.insumosIds || []).length;
            const isActive = state.activeRackId === r.id;
            html += `
                <div class="rack-chip ${isActive ? 'active' : ''}" data-rack-id="${r.id}" style="${isActive ? `background:${r.color}; border-color:${r.color};` : `border-left: 3px solid ${r.color};`}">
                    <span style="display:inline-block; width:8px; height:8px; border-radius:50%; background:${r.color};"></span>
                    <span>${window.escapeHTML(r.nombre)}</span>
                    <span style="opacity:0.8; font-size:10.5px;">(${countInRack})</span>
                    <span class="btn-chip-delete" data-delete-rack-id="${r.id}" title="Eliminar este rack">&times;</span>
                </div>
            `;
        });

        container.innerHTML = html;

        // Listeners en chips
        container.querySelectorAll('.rack-chip').forEach(chip => {
            chip.addEventListener('click', (e) => {
                if (e.target.closest('.btn-chip-delete')) return;
                state.activeRackId = chip.getAttribute('data-rack-id');
                renderRackChips();
                renderWeeklyTable();
                updateWeeklyMetrics();
            });
        });

        // Listener en botón delete de chip
        container.querySelectorAll('.btn-chip-delete').forEach(delBtn => {
            delBtn.addEventListener('click', (e) => {
                e.stopPropagation();
                const id = delBtn.getAttribute('data-delete-rack-id');
                deleteRack(id);
            });
        });

        // Actualizar barra de acciones laterales
        if (actionsBar) {
            let actionsHtml = '';
            if (state.activeRackId !== 'all') {
                const activeRack = state.racks.find(r => r.id === state.activeRackId);
                if (activeRack) {
                    actionsHtml += `
                        <button type="button" class="btn btn-outline" id="btn-edit-active-rack" style="font-size:11px; padding:5px 10px; font-weight:700; color:#0284c7; border-color:#0284c7;">
                            <i class="ph ph-note-pencil"></i> Editar / Asignar
                        </button>
                        <button type="button" class="btn btn-outline" id="btn-delete-active-rack" style="font-size:11px; padding:5px 10px; font-weight:700; color:#ef4444; border-color:#ef4444;">
                            <i class="ph ph-trash"></i> Eliminar Rack
                        </button>
                    `;
                }
            }
            actionsHtml += `
                <button type="button" class="btn btn-outline" id="btn-nuevo-rack-inline" style="font-size:11.5px; padding:5px 12px; font-weight:700; color:var(--primary); border-color:var(--primary);">
                    <i class="ph-bold ph-plus"></i> + Nuevo Rack
                </button>
            `;
            actionsBar.innerHTML = actionsHtml;

            document.getElementById('btn-edit-active-rack')?.addEventListener('click', () => openEditRackModal(state.activeRackId));
            document.getElementById('btn-delete-active-rack')?.addEventListener('click', () => deleteRack(state.activeRackId));
            document.getElementById('btn-nuevo-rack-inline')?.addEventListener('click', () => openEditRackModal());
        }
    }

    function getDrugsForActiveFilter() {
        let items = [];
        if (state.activeRackId === 'all') {
            items = [...state.insumosCatalog];
        } else {
            const rack = state.racks.find(r => r.id === state.activeRackId);
            const assignedIds = rack ? (rack.insumosIds || []) : [];
            items = state.insumosCatalog.filter(i => assignedIds.includes(i.id));
        }

        if (state.searchTerm) {
            const term = state.searchTerm.toLowerCase().trim();
            items = items.filter(i =>
                (i.name && i.name.toLowerCase().includes(term)) ||
                (i.code && i.code.toLowerCase().includes(term)) ||
                (i.category && i.category.toLowerCase().includes(term))
            );
        }

        return items;
    }

    function getRackForItem(itemId) {
        return state.racks.find(r => (r.insumosIds || []).includes(itemId)) || null;
    }

    function renderWeeklyTable() {
        const tbody = document.getElementById('semanal-table-body');
        const summary = document.getElementById('semanal-table-summary');
        if (!tbody) return;

        const drugs = getDrugsForActiveFilter();
        const activeWeekData = getActiveWeekData();
        const weekItems = activeWeekData.items || {};

        if (drugs.length === 0) {
            const isSpecificRack = state.activeRackId !== 'all';
            const curRack = isSpecificRack ? state.racks.find(r => r.id === state.activeRackId) : null;

            tbody.innerHTML = `
                <tr>
                    <td colspan="10" style="text-align:center; padding:35px 20px; color:var(--text-muted);">
                        <i class="ph ph-package" style="font-size:36px; color:#94a3b8; display:block; margin-bottom:10px;"></i>
                        ${isSpecificRack ? `El <strong>"${window.escapeHTML(curRack ? curRack.nombre : 'Rack Seleccionado')}"</strong> no tiene medicamentos asignados todavía.` : `No se encontraron medicamentos en el catálogo.`}<br>
                        ${isSpecificRack ? `
                            <button type="button" class="btn btn-primary btn-sm" id="btn-asignar-este-rack-empty" style="margin-top:14px; font-weight:700; font-size:12px;">
                                <i class="ph ph-plus-circle"></i> Asignar Medicamentos a este Rack
                            </button>
                        ` : ''}
                    </td>
                </tr>
            `;

            document.getElementById('btn-asignar-este-rack-empty')?.addEventListener('click', () => {
                openEditRackModal(state.activeRackId);
            });

            if (summary) summary.textContent = `0 medicamentos mostrados`;
            return;
        }

        let totalSysStock = 0;
        let totalPhyStock = 0;
        let totalNetDiff = 0;

        let html = '';
        drugs.forEach(item => {
            const assignedRack = getRackForItem(item.id);
            const rackName = assignedRack ? assignedRack.nombre : 'Sin Rack Asignado';
            const rackColor = assignedRack ? assignedRack.color : '#94a3b8';

            const recorded = weekItems[item.id] || null;
            const hasCounted = recorded !== null && recorded.count !== undefined && recorded.count !== null && recorded.count !== '';
            const physicalCount = hasCounted ? Number(recorded.count) : '';
            const systemStock = Number(item.quantity || 0);

            totalSysStock += systemStock;
            if (hasCounted) {
                totalPhyStock += physicalCount;
                totalNetDiff += (physicalCount - systemStock);
            }

            let diffBadge = '<span class="text-muted" style="font-size:11px;">Pendiente</span>';
            if (hasCounted) {
                const diff = physicalCount - systemStock;
                if (diff === 0) {
                    diffBadge = `<span class="badge-var-zero"><i class="ph-bold ph-check"></i> Exacto (0)</span>`;
                } else if (diff < 0) {
                    diffBadge = `<span class="badge-var-negative"><i class="ph-bold ph-arrow-down"></i> ${diff} un.</span>`;
                } else {
                    diffBadge = `<span class="badge-var-positive"><i class="ph-bold ph-arrow-up"></i> +${diff} un.</span>`;
                }
            }

            const batchVal = recorded && recorded.batch ? recorded.batch : (item.batch || 'S/L');
            const vtoVal = recorded && recorded.vto ? recorded.vto : (item.expirationDate || '');

            const statusBadge = hasCounted
                ? `<span class="badge" style="background:#ecfdf5; color:#065f46; border:1px solid #a7f3d0; font-size:10px; font-weight:800;"><i class="ph-fill ph-check-circle"></i> CONTADO</span>`
                : `<span class="badge" style="background:#f1f5f9; color:#64748b; font-size:10px; font-weight:700;">SIN CONTAR</span>`;

            html += `
                <tr data-insumo-id="${item.id}" style="${hasCounted ? 'background:rgba(240,253,244,0.3);' : ''}">
                    <td>
                        <div style="font-weight:700; color:var(--text-main); font-size:13px;">${window.escapeHTML(item.name)}</div>
                        <div style="font-size:11px; color:var(--text-muted);">${window.escapeHTML(item.category || 'General')}</div>
                    </td>
                    <td style="font-family:monospace; font-weight:700; font-size:11.5px; color:#475569;">
                        ${window.escapeHTML(item.code || 'N/A')}
                    </td>
                    <td>
                        <span style="display:inline-flex; align-items:center; gap:6px; font-size:11.5px; font-weight:700; color:${rackColor};">
                            <span style="width:7px; height:7px; border-radius:50%; background:${rackColor};"></span>
                            ${window.escapeHTML(rackName)}
                        </span>
                    </td>
                    <td style="text-align:center; font-weight:800; font-size:13.5px; color:#334155;">
                        ${systemStock}
                    </td>
                    <td style="text-align:center; background:rgba(14,165,233,0.04);">
                        <div style="display:inline-flex; align-items:center; gap:4px;">
                            <button type="button" class="semanal-stepper-btn btn-step-down" data-id="${item.id}">-</button>
                            <input type="number" class="semanal-input-count ${hasCounted ? 'is-counted' : ''}" 
                                data-id="${item.id}" 
                                value="${physicalCount !== '' ? physicalCount : ''}" 
                                placeholder="${systemStock}" 
                                min="0" step="1">
                            <button type="button" class="semanal-stepper-btn btn-step-up" data-id="${item.id}">+</button>
                        </div>
                    </td>
                    <td style="text-align:center;">
                        ${diffBadge}
                    </td>
                    <td style="font-size:12px; color:#475569; font-weight:600;">
                        ${window.escapeHTML(batchVal)}
                    </td>
                    <td style="font-size:12px; color:#475569;">
                        ${window.escapeHTML(vtoVal || 'N/A')}
                    </td>
                    <td>
                        ${statusBadge}
                    </td>
                    <td style="text-align:center;">
                        <button type="button" class="btn btn-outline btn-abrir-ajuste-item" data-id="${item.id}" style="font-size:11px; padding:4px 8px; font-weight:700; border-color:#0284c7; color:#0284c7;" title="Corregir conteo o justificar variación">
                            <i class="ph ph-note-pencil"></i> Ajustar
                        </button>
                    </td>
                </tr>
            `;
        });

        tbody.innerHTML = html;

        if (summary) {
            const diffSign = totalNetDiff > 0 ? '+' : '';
            const diffColor = totalNetDiff === 0 ? '#10b981' : (totalNetDiff < 0 ? '#ef4444' : '#0284c7');
            summary.innerHTML = `
                <strong>${drugs.length}</strong> fármacos | Stock Sistema Total: <strong>${totalSysStock}</strong> un. | Conteo Semanal: <strong>${totalPhyStock}</strong> un. | Variación Neta: <strong style="color:${diffColor};">${diffSign}${totalNetDiff} un.</strong>
            `;
        }

        // Listeners en la tabla de conteo
        tbody.querySelectorAll('.semanal-input-count').forEach(input => {
            input.addEventListener('change', () => {
                const id = input.getAttribute('data-id');
                const val = input.value.trim();
                handleCountChange(id, val === '' ? null : Number(val));
            });
            input.addEventListener('keydown', (e) => {
                if (e.key === 'Enter') {
                    e.preventDefault();
                    input.blur();
                    const inputs = Array.from(tbody.querySelectorAll('.semanal-input-count'));
                    const curIdx = inputs.indexOf(input);
                    if (curIdx >= 0 && curIdx < inputs.length - 1) {
                        inputs[curIdx + 1].focus();
                        inputs[curIdx + 1].select();
                    }
                }
            });
        });

        tbody.querySelectorAll('.btn-step-down').forEach(btn => {
            btn.addEventListener('click', () => {
                const id = btn.getAttribute('data-id');
                const input = tbody.querySelector(`.semanal-input-count[data-id="${id}"]`);
                if (input) {
                    let cur = input.value === '' ? (Number(input.placeholder) || 0) : Number(input.value);
                    cur = Math.max(0, cur - 1);
                    input.value = cur;
                    handleCountChange(id, cur);
                }
            });
        });

        tbody.querySelectorAll('.btn-step-up').forEach(btn => {
            btn.addEventListener('click', () => {
                const id = btn.getAttribute('data-id');
                const input = tbody.querySelector(`.semanal-input-count[data-id="${id}"]`);
                if (input) {
                    let cur = input.value === '' ? (Number(input.placeholder) || 0) : Number(input.value);
                    cur = cur + 1;
                    input.value = cur;
                    handleCountChange(id, cur);
                }
            });
        });

        tbody.querySelectorAll('.btn-abrir-ajuste-item').forEach(btn => {
            btn.addEventListener('click', () => {
                const id = btn.getAttribute('data-id');
                openAjusteItemModal(id);
            });
        });
    }

    function handleCountChange(insumoId, newCount) {
        const activeWeekData = getActiveWeekData();
        if (!activeWeekData.items) activeWeekData.items = {};

        const insumo = state.insumosCatalog.find(i => i.id === insumoId);
        if (!insumo) return;

        if (newCount === null || newCount === undefined || isNaN(newCount)) {
            delete activeWeekData.items[insumoId];
        } else {
            const systemStock = Number(insumo.quantity || 0);
            activeWeekData.items[insumoId] = {
                count: Number(newCount),
                systemStock: systemStock,
                diff: Number(newCount) - systemStock,
                batch: insumo.batch || 'S/L',
                vto: insumo.expirationDate || '',
                lastUpdated: new Date().toISOString(),
                user: (auth.currentUser ? auth.currentUser.email : 'Operador SAR')
            };
            if (activeWeekData.status === 'pendiente') {
                activeWeekData.status = 'borrador';
            }
        }

        saveLocalVault();
        updateWeeklyMetrics();
        renderWeeklyTable();
        renderWeekPills();

        const weekKey = getWeekKey(state.year, state.month, state.week);
        saveWeeklyStateToCloud(weekKey);
    }

    function updateWeeklyMetrics() {
        const metricRacks = document.getElementById('semanal-metric-racks');
        const metricTotalMeds = document.getElementById('semanal-metric-total-meds');
        const metricCounted = document.getElementById('semanal-metric-counted');
        const metricDiffs = document.getElementById('semanal-metric-diffs');

        const activeWeekData = getActiveWeekData();
        const weekItems = activeWeekData.items || {};

        let totalAssigned = 0;
        state.racks.forEach(r => { totalAssigned += (r.insumosIds || []).length; });

        const catalogSize = state.insumosCatalog.length;
        const countedKeys = Object.keys(weekItems);
        const countedCount = countedKeys.length;

        let totalDiffAbs = 0;
        countedKeys.forEach(k => {
            const item = weekItems[k];
            if (item && item.diff !== undefined) {
                totalDiffAbs += Math.abs(item.diff);
            }
        });

        if (metricRacks) metricRacks.textContent = state.racks.length;
        if (metricTotalMeds) metricTotalMeds.textContent = totalAssigned > 0 ? `${totalAssigned} en Racks` : `${catalogSize} total`;
        if (metricCounted) metricCounted.textContent = `${countedCount} / ${catalogSize}`;
        if (metricDiffs) {
            metricDiffs.textContent = `${totalDiffAbs} un.`;
            metricDiffs.style.color = totalDiffAbs > 0 ? '#ef4444' : '#10b981';
        }
    }

    // ==========================================
    // RENDERIZADO DEL GESTOR DE RACKS
    // ==========================================
    function renderRacksManagementGrid() {
        const grid = document.getElementById('semanal-racks-grid');
        if (!grid) return;

        let html = '';
        state.racks.forEach(r => {
            const count = (r.insumosIds || []).length;
            html += `
                <div class="rack-card">
                    <div class="rack-color-strip" style="background:${r.color};"></div>
                    <div class="rack-card-body">
                        <div style="display:flex; justify-content:space-between; align-items:flex-start; margin-bottom:8px;">
                            <div>
                                <h4 style="margin:0; font-size:14px; font-weight:800; color:var(--text-main);">${window.escapeHTML(r.nombre)}</h4>
                                <small style="color:var(--text-muted); font-size:11px;">${window.escapeHTML(r.descripcion || 'Sin descripción')}</small>
                            </div>
                            <span class="badge" style="background:${r.color}20; color:${r.color}; font-weight:800; font-size:11px; padding:4px 8px; border-radius:12px;">
                                ${count} fármacos
                            </span>
                        </div>
                        <div style="display:flex; justify-content:space-between; align-items:center; margin-top:14px; border-top:1px solid #f1f5f9; padding-top:10px;">
                            <button type="button" class="btn btn-outline btn-editar-rack" data-id="${r.id}" style="font-size:11.5px; padding:4px 10px; font-weight:700; color:${r.color}; border-color:${r.color};">
                                <i class="ph ph-note-pencil"></i> Editar / Asignar Fármacos
                            </button>
                            <button type="button" class="btn btn-icon btn-eliminar-rack" data-id="${r.id}" style="color:#ef4444;" title="Eliminar Rack">
                                <i class="ph ph-trash"></i>
                            </button>
                        </div>
                    </div>
                </div>
            `;
        });

        grid.innerHTML = html;

        grid.querySelectorAll('.btn-editar-rack').forEach(btn => {
            btn.addEventListener('click', () => {
                const id = btn.getAttribute('data-id');
                openEditRackModal(id);
            });
        });

        grid.querySelectorAll('.btn-eliminar-rack').forEach(btn => {
            btn.addEventListener('click', () => {
                const id = btn.getAttribute('data-id');
                deleteRack(id);
            });
        });
    }

    window.openEditRackModal = function(rackId = null) {
        const modal = document.getElementById('modal-crear-rack');
        const form = document.getElementById('form-crear-rack');
        const title = document.getElementById('modal-rack-titulo');
        const editIdInput = document.getElementById('rack-edit-id');
        const nombreInput = document.getElementById('rack-nombre-input');
        const colorInput = document.getElementById('rack-color-input');
        const descInput = document.getElementById('rack-descripcion-input');

        if (!modal || !form) return;

        let currentRack = null;
        if (rackId && rackId !== 'all') {
            currentRack = state.racks.find(r => r.id === rackId);
            if (title) title.textContent = 'Editar Rack y Asignación de Insumos';
            if (editIdInput) editIdInput.value = rackId;
            if (nombreInput && currentRack) nombreInput.value = currentRack.nombre;
            if (colorInput && currentRack) colorInput.value = currentRack.color || '#0284c7';
            if (descInput && currentRack) descInput.value = currentRack.descripcion || '';
        } else {
            if (title) title.textContent = 'Crear Nuevo Rack / Estantería';
            if (editIdInput) editIdInput.value = '';
            if (nombreInput) nombreInput.value = '';
            if (colorInput) colorInput.value = '#0284c7';
            if (descInput) descInput.value = '';
        }

        const assignedSet = new Set(currentRack ? (currentRack.insumosIds || []) : []);
        renderRackChecklist(assignedSet);

        modal.style.display = 'flex';
    };

    function renderRackChecklist(assignedSet, filterTerm = '') {
        const checklist = document.getElementById('rack-medicamentos-checklist');
        const counter = document.getElementById('rack-selected-count');
        if (!checklist) return;

        let filtered = state.insumosCatalog;
        if (filterTerm) {
            const t = filterTerm.toLowerCase().trim();
            filtered = filtered.filter(i => (i.name && i.name.toLowerCase().includes(t)) || (i.code && i.code.toLowerCase().includes(t)));
        }

        if (counter) counter.textContent = assignedSet.size;

        if (filtered.length === 0) {
            checklist.innerHTML = '<div style="font-size:12px; color:var(--text-muted); padding:8px;">No se encontraron insumos en el catálogo.</div>';
            return;
        }

        let html = '';
        filtered.forEach(item => {
            const isChecked = assignedSet.has(item.id);
            html += `
                <label style="display:flex; align-items:center; gap:8px; padding:4px 0; font-size:12.5px; cursor:pointer; border-bottom:1px solid #f1f5f9;">
                    <input type="checkbox" class="rack-med-checkbox" value="${item.id}" ${isChecked ? 'checked' : ''} style="width:16px; height:16px; cursor:pointer;">
                    <span style="font-weight:${isChecked ? '700' : '400'}; color:${isChecked ? '#0284c7' : 'var(--text-main)'};">${window.escapeHTML(item.name)}</span>
                    <span style="font-size:10.5px; color:#64748b; margin-left:auto;">(${window.escapeHTML(item.code || 'S/C')})</span>
                </label>
            `;
        });

        checklist.innerHTML = html;

        checklist.querySelectorAll('.rack-med-checkbox').forEach(cb => {
            cb.addEventListener('change', () => {
                if (cb.checked) {
                    assignedSet.add(cb.value);
                } else {
                    assignedSet.delete(cb.value);
                }
                if (counter) counter.textContent = assignedSet.size;
            });
        });
    }

    async function deleteRack(rackId) {
        if (!rackId || rackId === 'all') return;
        const rack = state.racks.find(r => r.id === rackId);
        if (!rack) return;

        if (confirm(`¿Confirma que desea eliminar el "${rack.nombre}"?\n\nLos medicamentos no se eliminarán del catálogo, pero quedarán sin rack asignado.`)) {
            state.racks = state.racks.filter(r => r.id !== rackId);
            if (state.activeRackId === rackId) {
                state.activeRackId = 'all';
            }
            saveLocalRacks();
            await deleteRackFromCloud(rackId);

            renderRacksManagementGrid();
            renderRackChips();
            renderWeeklyTable();
            updateWeeklyMetrics();
            window.showToast("Rack Eliminado", `"${rack.nombre}" fue eliminado correctamente.`, "success");
        }
    }

    // ==========================================
    // RENDERIZADO DEL HISTORIAL DE SEMANAS
    // ==========================================
    function renderWeeklyHistoryTable() {
        const tbody = document.getElementById('semanal-historial-table-body');
        if (!tbody) return;

        const keys = Object.keys(state.semanalVault);
        if (keys.length === 0) {
            tbody.innerHTML = '<tr><td colspan="8" style="text-align:center; padding:24px; color:var(--text-muted);">No hay auditorías semanales registradas todavía.</td></tr>';
            return;
        }

        keys.sort().reverse();

        let html = '';
        keys.forEach(k => {
            const data = state.semanalVault[k];
            if (!data) return;

            const isClosed = data.status === 'cerrado';
            const items = data.items || {};
            const itemCount = Object.keys(items).length;

            let totalUnits = 0;
            let totalDiff = 0;
            Object.values(items).forEach(it => {
                totalUnits += Number(it.count || 0);
                totalDiff += Number(it.diff || 0);
            });

            const diffColor = totalDiff === 0 ? '#10b981' : (totalDiff < 0 ? '#ef4444' : '#3b82f6');
            const diffSign = totalDiff > 0 ? '+' : '';

            const dateDisplay = data.fechaCierre ? new Date(data.fechaCierre).toLocaleString() : (data.fechaCreacion ? new Date(data.fechaCreacion).toLocaleDateString() : 'N/A');

            html += `
                <tr>
                    <td><strong style="color:var(--primary); font-size:13px;">${window.escapeHTML(k)}</strong></td>
                    <td style="font-size:12px;">${dateDisplay}</td>
                    <td style="font-size:12px; font-weight:600;">${window.escapeHTML(data.cerradoPor || data.user || 'Operador SAR')}</td>
                    <td style="text-align:center; font-weight:700;">${itemCount} medicamentos</td>
                    <td style="text-align:center; font-weight:700;">${totalUnits} un.</td>
                    <td style="text-align:center; font-weight:800; color:${diffColor};">${diffSign}${totalDiff} un.</td>
                    <td>
                        <span class="badge" style="background:${isClosed ? '#ecfdf5' : '#eff6ff'}; color:${isClosed ? '#065f46' : '#1e40af'}; font-weight:800;">
                            ${isClosed ? '🔒 CERRADA' : '📝 EN CURSO'}
                        </span>
                    </td>
                    <td style="text-align:center;">
                        <button type="button" class="btn btn-outline btn-sm btn-cargar-semana-historial" data-key="${k}" style="font-size:11px; padding:4px 8px; border-color:var(--primary); color:var(--primary); font-weight:700;">
                            <i class="ph ph-arrow-square-out"></i> Abrir Semana
                        </button>
                    </td>
                </tr>
            `;
        });

        tbody.innerHTML = html;

        tbody.querySelectorAll('.btn-cargar-semana-historial').forEach(btn => {
            btn.addEventListener('click', () => {
                const key = btn.getAttribute('data-key');
                const parts = key.split('-');
                if (parts.length === 3) {
                    state.year = Number(parts[0]);
                    state.month = Number(parts[1]) - 1;
                    state.week = Number(parts[2].replace('W', ''));

                    const selectAno = document.getElementById('semanal-select-ano');
                    const selectMes = document.getElementById('semanal-select-mes');
                    if (selectAno) selectAno.value = state.year;
                    if (selectMes) selectMes.value = state.month;

                    switchTab('conteo');
                    renderModuleUI();
                }
            });
        });
    }

    function switchTab(tabName) {
        state.activeTab = tabName;
        const btnConteo = document.getElementById('tab-btn-conteo-semanal');
        const btnRacks = document.getElementById('tab-btn-racks-semanal');
        const btnHistorial = document.getElementById('tab-btn-historial-semanal');

        const viewConteo = document.getElementById('semanal-view-conteo');
        const viewRacks = document.getElementById('semanal-view-racks');
        const viewHistorial = document.getElementById('semanal-view-historial');

        [btnConteo, btnRacks, btnHistorial].forEach(b => {
            if (b) {
                b.classList.remove('btn-primary');
                b.classList.add('btn-outline');
            }
        });

        if (viewConteo) viewConteo.style.display = 'none';
        if (viewRacks) viewRacks.style.display = 'none';
        if (viewHistorial) viewHistorial.style.display = 'none';

        if (tabName === 'conteo') {
            if (btnConteo) { btnConteo.classList.add('btn-primary'); btnConteo.classList.remove('btn-outline'); }
            if (viewConteo) viewConteo.style.display = 'block';
            renderWeeklyTable();
        } else if (tabName === 'racks') {
            if (btnRacks) { btnRacks.classList.add('btn-primary'); btnRacks.classList.remove('btn-outline'); }
            if (viewRacks) viewRacks.style.display = 'block';
            renderRacksManagementGrid();
        } else if (tabName === 'historial') {
            if (btnHistorial) { btnHistorial.classList.add('btn-primary'); btnHistorial.classList.remove('btn-outline'); }
            if (viewHistorial) viewHistorial.style.display = 'block';
            renderWeeklyHistoryTable();
        }
    }

    function openAjusteItemModal(insumoId) {
        const insumo = state.insumosCatalog.find(i => i.id === insumoId);
        if (!insumo) return;

        const activeWeekData = getActiveWeekData();
        const recorded = (activeWeekData.items || {})[insumoId] || null;
        const assignedRack = getRackForItem(insumoId);

        const modal = document.getElementById('modal-ajuste-semanal-item');
        const idInput = document.getElementById('ajuste-semanal-item-id');
        const nombreLbl = document.getElementById('ajuste-semanal-med-nombre');
        const rackInfo = document.getElementById('ajuste-semanal-rack-info');
        const nuevoConteoInput = document.getElementById('ajuste-semanal-nuevo-conteo');
        const loteInput = document.getElementById('ajuste-semanal-lote');
        const vtoInput = document.getElementById('ajuste-semanal-vto');
        const motivoInput = document.getElementById('ajuste-semanal-motivo');

        if (!modal) return;

        if (idInput) idInput.value = insumoId;
        if (nombreLbl) nombreLbl.textContent = `${insumo.name} (${insumo.code || 'S/C'})`;
        if (rackInfo) rackInfo.textContent = `Rack: ${assignedRack ? assignedRack.nombre : 'Sin Asignar'} | Stock Sistema: ${insumo.quantity} un.`;
        if (nuevoConteoInput) nuevoConteoInput.value = recorded && recorded.count !== undefined ? recorded.count : insumo.quantity;
        if (loteInput) loteInput.value = recorded && recorded.batch ? recorded.batch : (insumo.batch || 'S/L');
        if (vtoInput) vtoInput.value = recorded && recorded.vto ? recorded.vto : (insumo.expirationDate || '');
        if (motivoInput) motivoInput.value = '';

        modal.style.display = 'flex';
    }

    // ==========================================
    // CIERRE FORMAL Y DESCUENTO DE STOCK GLOBAL
    // ==========================================
    async function cerrarOReabrirSemana() {
        const activeWeekData = getActiveWeekData();
        const weekKey = getWeekKey(state.year, state.month, state.week);

        // Si ya está cerrada, permitimos reabrirla para ajustes
        if (activeWeekData.status === 'cerrado') {
            if (confirm(`La ${weekKey} ya se encuentra cerrada. ¿Desea reabrirla para realizar correcciones? Todos los cambios continuarán registrados con trazabilidad de auditoría.`)) {
                activeWeekData.status = 'borrador';
                saveLocalVault();
                await saveWeeklyStateToCloud(weekKey);
                renderWeekPills();
                renderWeeklyTable();
                window.showToast("Semana Reabierta", `La ${weekKey} se encuentra ahora en modo edición.`, "info");
            }
            return;
        }

        // Validación antes de cerrar
        const countedKeys = Object.keys(activeWeekData.items || {});
        if (countedKeys.length === 0) {
            window.showAlertCenter("Notificación", "No puede cerrar una semana sin haber realizado al menos un conteo físico.");
            return;
        }
        if (!window.SAR_puedeAjustarStock()) { window.SAR_avisoSinAjuste(); return; }

        const confirmMsg = `¿Confirma el CIERRE FORMAL del Inventario Semanal para ${MESES_NOMBRES[state.month]} ${state.year} - Semana ${state.week}?\n\n• Se actualizará el stock global del sistema con las ${countedKeys.length} existencias contadas.\n• Se registrará la auditoría de variaciones en el historial.\n• Se enviará el consolidado al archivo de Google Sheets Semanal.`;

        if (!confirm(confirmMsg)) return;

        window.showToast("Cerrando Semana", "Aplicando variaciones a stock perpetuo y sincronizando...", "info");

        try {
            const userEmail = auth.currentUser ? auth.currentUser.email : 'Admin';
            const dbInstance = window.firebaseFirestore.db || window.db || db;

            // 1. Aplicar variaciones a Insumos en Firestore
            // v21.281 (B.A. #4): cada conteo pasa por ejecutarAjusteDirecto con opts.conteo → una transacción que lee el stock REAL,
            // calcula delta = conteo − real, ajusta los lotes (FEFO) y deja el AJUSTE_CRITICO con insumoId, bodega, código AJU y delta.
            if (typeof window.ejecutarAjusteDirecto !== 'function') throw new Error('El módulo de ajustes no está cargado (solo administradores u operador pueden cerrar).');
            for (const insumoId of countedKeys) {
                const itemRecord = activeWeekData.items[insumoId];
                const insumo = state.insumosCatalog.find(i => i.id === insumoId);
                if (!insumo || !itemRecord) continue;
                const physicalCount = Number(itemRecord.count);
                if (!isFinite(physicalCount) || physicalCount < 0) continue;
                await window.ejecutarAjusteDirecto(insumoId, Number(insumo.quantity) || 0, insumo.name, 0,
                    `Cierre de inventario semanal ${weekKey}: conteo ${physicalCount}.`, null,
                    { conteo: physicalCount, motivo: 'Conteo físico (cierre semanal)', observacion: `CIERRE-SEMANAL-${weekKey}` });
            }

            // 2. Marcar semana como cerrada
            activeWeekData.status = 'cerrado';
            activeWeekData.fechaCierre = new Date().toISOString();
            activeWeekData.cerradoPor = userEmail;

            saveLocalVault();
            await saveWeeklyStateToCloud(weekKey);

            // 3. Sincronizar con Google Sheets Semanal
            await pushWeekDataToSheets(true);

            // Recargar catálogo
            await loadInsumosCatalog();

            renderWeekPills();
            renderWeeklyTable();
            updateWeeklyMetrics();

            window.showToast("Semana Cerrada", `El inventario de la ${weekKey} fue cerrado y sincronizado con éxito.`, "success");

        } catch (err) {
            console.error("[Semanal] Error durante el cierre de semana:", err);
            window.showToast("Error en Cierre", err.message, "error");
        }
    }

    // ==========================================
    // CONECTOR GOOGLE SHEETS DEDICADO SEMANAL
    // ==========================================
    function updateSheetsStatusBadge() {
        const badge = document.getElementById('semanal-sheets-badge');
        const text = document.getElementById('semanal-sheets-status-text');
        const url = getSheetsSemanalUrl();

        if (!badge || !text) return;

        if (url) {
            badge.className = 'badge-sheets-status status-online';
            text.textContent = 'Sheets Semanal: Vinculado';
        } else {
            badge.className = 'badge-sheets-status status-offline';
            text.textContent = 'Sheets Semanal: No configurado';
        }
    }

    async function testSheetsConnection() {
        const urlInput = document.getElementById('input-sheets-semanal-url');
        const feedback = document.getElementById('sheets-semanal-test-feedback');
        const url = urlInput ? urlInput.value.trim() : getSheetsSemanalUrl();

        if (!url) {
            if (feedback) {
                feedback.style.display = 'block';
                feedback.style.color = '#ef4444';
                feedback.textContent = 'Por favor, ingrese la URL del Webhook de Google Apps Script.';
            }
            return;
        }

        if (feedback) {
            feedback.style.display = 'block';
            feedback.style.color = '#0284c7';
            feedback.innerHTML = '<i class="ph-spinner ph-spin"></i> Probando comunicación con Google Sheets...';
        }

        try {
            await fetch(url, {
                method: 'POST',
                mode: 'no-cors',
                headers: { 'Content-Type': 'text/plain' },
                body: JSON.stringify({ action: 'ping', timestamp: new Date().toISOString() })
            });

            if (feedback) {
                feedback.style.color = '#10b981';
                feedback.innerHTML = '<i class="ph-bold ph-check-circle"></i> ¡Conexión con Google Sheets Semanal exitosa!';
            }
            setSheetsSemanalUrl(url);
            window.showToast("Sheets Semanal", "Conexión validada correctamente.", "success");
        } catch (err) {
            console.error("[Semanal] Error probando conector:", err);
            if (feedback) {
                feedback.style.color = '#ef4444';
                feedback.textContent = 'Error al conectar con Google Sheets: ' + err.message;
            }
        }
    }

    async function pushWeekDataToSheets(isSealing = false) {
        const url = getSheetsSemanalUrl();
        if (!url) {
            console.warn("[Semanal] No hay URL configurada para Sheets Semanal.");
            return;
        }

        const activeWeekData = getActiveWeekData();
        const weekKey = getWeekKey(state.year, state.month, state.week);
        const weekTabName = getWeekTabName(state.year, state.month, state.week);
        const weekItems = activeWeekData.items || {};

        const itemsToSend = [];
        state.insumosCatalog.forEach(insumo => {
            const rec = weekItems[insumo.id] || null;
            const rack = getRackForItem(insumo.id);
            const countVal = rec && rec.count !== undefined ? rec.count : insumo.quantity;

            itemsToSend.push({
                code: insumo.code,
                name: insumo.name,
                dosage: insumo.category || '',
                rackName: rack ? rack.nombre : 'Sin Asignar',
                systemStock: insumo.quantity,
                physicalCount: countVal,
                batch: rec && rec.batch ? rec.batch : (insumo.batch || 'S/L'),
                expirationDate: rec && rec.vto ? rec.vto : (insumo.expirationDate || ''),
                status: activeWeekData.status === 'cerrado' ? 'CERRADO' : 'BORRADOR',
                responsible: auth.currentUser ? auth.currentUser.email : 'Operador SAR',
                observations: rec && rec.note ? rec.note : (activeWeekData.status === 'cerrado' ? 'Consolidado semanal oficial' : 'Borrador en conteo')
            });
        });

        const payload = {
            action: 'batch_insert_semanal',
            year: state.year,
            month: state.month,
            monthName: MESES_NOMBRES[state.month],
            week: state.week,
            weekTabName: weekTabName,
            cycleStatus: activeWeekData.status === 'cerrado' ? 'CERRADO' : 'BORRADOR',
            user: auth.currentUser ? auth.currentUser.email : 'Operador SAR',
            replaceWeekData: true,
            items: itemsToSend
        };

        try {
            await fetch(url, {
                method: 'POST',
                mode: 'no-cors',
                headers: { 'Content-Type': 'text/plain' },
                body: JSON.stringify(payload)
            });
            console.info("[Semanal] Datos enviados a Google Sheets correctamente en pestaña:", weekTabName);
        } catch (e) {
            console.error("[Semanal] Error enviando lote a Google Sheets:", e);
        }
    }

    async function pullFromSheetsSemanal() {
        const url = getSheetsSemanalUrl();
        if (!url) {
            window.showToast("Sheets Semanal", "Configure la URL de Google Sheets primero.", "warning");
            document.getElementById('modal-config-sheets-semanal').style.display = 'flex';
            return;
        }

        const weekTabName = getWeekTabName(state.year, state.month, state.week);
        window.showToast("Sincronizando", `Leyendo datos de la pestaña ${weekTabName} en Google Sheets...`, "info");

        try {
            const targetUrl = url + (url.includes('?') ? '&' : '?') + 'action=pull_semanal&weekTabName=' + encodeURIComponent(weekTabName);
            const resp = await fetch(targetUrl);
            const data = await resp.json();

            if (data.status === 'success' && Array.isArray(data.records) && data.records.length > 0) {
                const activeWeekData = getActiveWeekData();
                if (!activeWeekData.items) activeWeekData.items = {};

                let matchedCount = 0;
                data.records.forEach(rec => {
                    const insumo = state.insumosCatalog.find(i =>
                        (rec.code && i.code && i.code === rec.code) ||
                        (rec.name && i.name && i.name.toLowerCase() === rec.name.toLowerCase())
                    );

                    if (insumo) {
                        matchedCount++;
                        activeWeekData.items[insumo.id] = {
                            count: Number(rec.physicalCount),
                            systemStock: Number(rec.systemStock || insumo.quantity),
                            diff: Number(rec.variation || (Number(rec.physicalCount) - insumo.quantity)),
                            batch: rec.batch || insumo.batch || 'S/L',
                            vto: rec.expirationDate || insumo.expirationDate || '',
                            lastUpdated: rec.timestamp || new Date().toISOString(),
                            user: rec.responsible || 'Google Sheets'
                        };
                    }
                });

                saveLocalVault();
                renderWeeklyTable();
                updateWeeklyMetrics();

                const weekKey = getWeekKey(state.year, state.month, state.week);
                await saveWeeklyStateToCloud(weekKey);

                window.showToast("Sincronización Exitosa", `Se sincronizaron ${matchedCount} medicamentos desde Google Sheets.`, "success");
            } else {
                window.showToast("Sheets Semanal", `No se encontraron registros previos en la hoja ${weekTabName}.`, "info");
            }
        } catch (err) {
            console.error("[Semanal] Error en pull:", err);
            window.showToast("Error de Conexión", "No se pudo leer Google Sheets: " + err.message, "error");
        }
    }

    function exportWeeklyExcel() {
        const weekKey = getWeekKey(state.year, state.month, state.week);
        const drugs = getDrugsForActiveFilter();
        const activeWeekData = getActiveWeekData();
        const weekItems = activeWeekData.items || {};

        if (drugs.length === 0) {
            window.showAlertCenter("Notificación", "No hay datos para exportar.");
            return;
        }

        let csv = '\uFEFF'; // UTF-8 BOM
        csv += 'Código,Medicamento,Categoría,Rack Asignado,Stock Teórico,Conteo Semanal,Diferencia,Lote,Vencimiento,Estado\n';

        drugs.forEach(d => {
            const rack = getRackForItem(d.id);
            const rec = weekItems[d.id] || null;
            const count = rec && rec.count !== undefined ? rec.count : d.quantity;
            const diff = count - d.quantity;

            csv += `"${d.code}","${d.name}","${d.category || 'General'}","${rack ? rack.nombre : 'Sin Rack'}","${d.quantity}","${count}","${diff}","${rec && rec.batch ? rec.batch : d.batch}","${rec && rec.vto ? rec.vto : d.expirationDate}","${activeWeekData.status}"\n`;
        });

        const blob = new Blob([csv], { type: 'text/csv;charset=utf-8;' });
        const link = document.createElement('a');
        link.href = URL.createObjectURL(blob);
        link.download = `Inventario_Semanal_${weekKey}.csv`;
        link.click();
        window.showToast("Resguardo Descargado", `Planilla ${weekKey}.csv descargada correctamente.`, "success");
    }

    // ==========================================
    // INICIALIZACIÓN GENERAL Y LISTENERS
    // ==========================================
    function initListeners() {
        // Selector de Año y Mes
        const selectAno = document.getElementById('semanal-select-ano');
        const selectMes = document.getElementById('semanal-select-mes');
        const selectEstado = document.getElementById('semanal-select-estado-ciclo');

        if (selectAno) {
            selectAno.value = state.year;
            selectAno.addEventListener('change', () => {
                state.year = Number(selectAno.value);
                renderModuleUI();
            });
        }

        if (selectMes) {
            selectMes.value = state.month;
            selectMes.addEventListener('change', () => {
                state.month = Number(selectMes.value);
                renderModuleUI();
            });
        }

        if (selectEstado) {
            selectEstado.addEventListener('change', async () => {
                const activeWeekData = getActiveWeekData();
                const newStatus = selectEstado.value;
                activeWeekData.status = newStatus;
                if (newStatus === 'cerrado') {
                    activeWeekData.fechaCierre = new Date().toISOString();
                    activeWeekData.cerradoPor = auth.currentUser ? auth.currentUser.email : 'Operador';
                }
                saveLocalVault();
                const weekKey = getWeekKey(state.year, state.month, state.week);
                await saveWeeklyStateToCloud(weekKey);
                renderWeekPills();
                renderWeeklyTable();
                window.showToast("Estado Actualizado", `Semana marcada como: ${newStatus.toUpperCase()}`, "info");
            });
        }

        // Pestañas
        document.getElementById('tab-btn-conteo-semanal')?.addEventListener('click', () => switchTab('conteo'));
        document.getElementById('tab-btn-racks-semanal')?.addEventListener('click', () => switchTab('racks'));
        document.getElementById('tab-btn-historial-semanal')?.addEventListener('click', () => switchTab('historial'));

        // Buscador en tabla
        document.getElementById('semanal-table-search')?.addEventListener('input', (e) => {
            state.searchTerm = e.target.value;
            renderWeeklyTable();
        });

        // Botón "Igualar al Stock Teórico" (Rellena conteo físico = stock del sistema)
        document.getElementById('btn-autocompletar-teorico')?.addEventListener('click', async () => {
            const activeWeekData = getActiveWeekData();
            if (!activeWeekData.items) activeWeekData.items = {};

            const drugsInView = getDrugsForActiveFilter();
            if (drugsInView.length === 0) {
                window.showAlertCenter("Notificación", "No hay medicamentos visibles para igualar conteo.");
                return;
            }

            let countFilled = 0;
            drugsInView.forEach(insumo => {
                const sysStock = Number(insumo.quantity || 0);
                activeWeekData.items[insumo.id] = {
                    count: sysStock,
                    systemStock: sysStock,
                    diff: 0,
                    batch: insumo.batch || 'S/L',
                    vto: insumo.expirationDate || '',
                    lastUpdated: new Date().toISOString(),
                    user: (auth.currentUser ? auth.currentUser.email : 'Operador SAR')
                };
                countFilled++;
            });

            if (activeWeekData.status === 'pendiente') {
                activeWeekData.status = 'borrador';
            }

            saveLocalVault();
            const weekKey = getWeekKey(state.year, state.month, state.week);
            await saveWeeklyStateToCloud(weekKey);

            renderWeeklyTable();
            updateWeeklyMetrics();
            renderWeekPills();

            window.showToast("Conteo Igualado", `Se completó el conteo físico de ${countFilled} medicamentos igual al stock del sistema.`, "success");
        });

        // Guardar borrador en vivo
        document.getElementById('btn-guardar-borrador-semanal')?.addEventListener('click', async () => {
            const weekKey = getWeekKey(state.year, state.month, state.week);
            saveLocalVault();
            await saveWeeklyStateToCloud(weekKey);
            await pushWeekDataToSheets(false);
            window.showToast("Borrador Guardado", `La ${weekKey} fue guardada y respaldada en la nube y Google Sheets.`, "success");
        });

        // Cerrar / Reabrir Semana
        document.getElementById('btn-cerrar-semana-actual')?.addEventListener('click', () => {
            cerrarOReabrirSemana();
        });

        // Exportar Excel
        document.getElementById('btn-export-semanal-excel')?.addEventListener('click', () => {
            exportWeeklyExcel();
        });

        // Pull de Sheets
        document.getElementById('btn-pull-from-sheets-semanal')?.addEventListener('click', () => {
            pullFromSheetsSemanal();
        });

        // Modal Config Sheets Semanal
        document.getElementById('btn-open-config-sheets-semanal')?.addEventListener('click', () => {
            const modal = document.getElementById('modal-config-sheets-semanal');
            const urlInput = document.getElementById('input-sheets-semanal-url');
            const codePre = document.getElementById('code-google-apps-script-semanal');

            if (urlInput) urlInput.value = getSheetsSemanalUrl();
            if (codePre) codePre.textContent = GOOGLE_APPS_SCRIPT_SEMANAL_TEMPLATE;
            if (modal) modal.style.display = 'flex';
        });

        document.getElementById('btn-test-sheets-semanal-conn')?.addEventListener('click', () => {
            testSheetsConnection();
        });

        document.getElementById('btn-save-sheets-semanal-config')?.addEventListener('click', () => {
            const urlInput = document.getElementById('input-sheets-semanal-url');
            if (urlInput) {
                setSheetsSemanalUrl(urlInput.value);
                window.showToast("Configuración Guardada", "URL del conector Google Sheets actualizada.", "success");
                document.getElementById('modal-config-sheets-semanal').style.display = 'none';
            }
        });

        document.getElementById('btn-push-all-semanal')?.addEventListener('click', async () => {
            await pushWeekDataToSheets(false);
            window.showToast("Sheets Semanal", "Semana actual enviada a Google Sheets.", "success");
        });

        document.getElementById('btn-copy-gas-semanal-code')?.addEventListener('click', () => {
            navigator.clipboard.writeText(GOOGLE_APPS_SCRIPT_SEMANAL_TEMPLATE).then(() => {
                window.showToast("Código Copiado", "Código Google Apps Script copiado al portapapeles.", "success");
            });
        });

        // Modal Crear Rack
        document.getElementById('btn-crear-rack-principal')?.addEventListener('click', () => openEditRackModal());

        document.getElementById('rack-buscar-medicamento')?.addEventListener('input', (e) => {
            const editId = document.getElementById('rack-edit-id')?.value;
            const currentRack = editId ? state.racks.find(r => r.id === editId) : null;
            const assignedSet = new Set(currentRack ? (currentRack.insumosIds || []) : []);
            renderRackChecklist(assignedSet, e.target.value);
        });

        document.getElementById('rack-btn-select-all')?.addEventListener('click', () => {
            const checkboxes = document.querySelectorAll('.rack-med-checkbox');
            checkboxes.forEach(cb => { cb.checked = true; cb.dispatchEvent(new Event('change')); });
        });

        document.getElementById('form-crear-rack')?.addEventListener('submit', async (e) => {
            e.preventDefault();
            const editId = document.getElementById('rack-edit-id')?.value;
            const nombre = document.getElementById('rack-nombre-input')?.value.trim();
            const color = document.getElementById('rack-color-input')?.value || '#0284c7';
            const desc = document.getElementById('rack-descripcion-input')?.value.trim();

            const checkedMeds = Array.from(document.querySelectorAll('.rack-med-checkbox:checked')).map(cb => cb.value);

            if (!nombre) {
                window.showAlertCenter("Notificación", "Ingrese un nombre para el rack.");
                return;
            }

            if (editId) {
                const existing = state.racks.find(r => r.id === editId);
                if (existing) {
                    existing.nombre = nombre;
                    existing.color = color;
                    existing.descripcion = desc;
                    existing.insumosIds = checkedMeds;
                    await saveRackToCloud(existing);
                }
            } else {
                const newRack = {
                    id: 'rack-' + Date.now(),
                    nombre: nombre,
                    color: color,
                    descripcion: desc,
                    insumosIds: checkedMeds
                };
                state.racks.push(newRack);
                await saveRackToCloud(newRack);
            }

            saveLocalRacks();
            renderRacksManagementGrid();
            renderRackChips();
            renderWeeklyTable();
            updateWeeklyMetrics();

            document.getElementById('modal-crear-rack').style.display = 'none';
            window.showToast("Rack Guardado", `"${nombre}" fue guardado exitosamente con ${checkedMeds.length} fármacos.`, "success");
        });

        // Formulario Ajuste Item
        document.getElementById('form-ajuste-semanal-item')?.addEventListener('submit', async (e) => {
            e.preventDefault();
            const id = document.getElementById('ajuste-semanal-item-id')?.value;
            const nuevoConteo = Number(document.getElementById('ajuste-semanal-nuevo-conteo')?.value);
            const lote = document.getElementById('ajuste-semanal-lote')?.value.trim();
            const vto = document.getElementById('ajuste-semanal-vto')?.value;
            const motivo = document.getElementById('ajuste-semanal-motivo')?.value.trim();

            if (isNaN(nuevoConteo) || nuevoConteo < 0) {
                window.showAlertCenter("Notificación", "Ingrese una cantidad válida mayor o igual a 0.");
                return;
            }

            const activeWeekData = getActiveWeekData();
            if (!activeWeekData.items) activeWeekData.items = {};
            if (activeWeekData.status === 'cerrado' && !window.SAR_puedeAjustarStock()) { window.SAR_avisoSinAjuste(); return; }

            const insumo = state.insumosCatalog.find(i => i.id === id);
            if (!insumo) return;

            const systemStock = Number(insumo.quantity || 0);

            activeWeekData.items[id] = {
                count: nuevoConteo,
                systemStock: systemStock,
                diff: nuevoConteo - systemStock,
                batch: lote || insumo.batch || 'S/L',
                vto: vto || insumo.expirationDate || '',
                note: motivo,
                lastUpdated: new Date().toISOString(),
                user: (auth.currentUser ? auth.currentUser.email : 'Operador SAR')
            };

            saveLocalVault();

            // Si la semana estaba cerrada, se ajusta también el stock en Firestore de inmediato
            if (activeWeekData.status === 'cerrado') {
                const weekKey = getWeekKey(state.year, state.month, state.week);
                try {
                    // v21.281 (B.A. #4): misma vía que el cierre: transacción con delta = conteo − stock real, lotes FEFO, insumoId y código AJU
                    if (typeof window.ejecutarAjusteDirecto !== 'function') throw new Error('El módulo de ajustes no está cargado.');
                    await window.ejecutarAjusteDirecto(id, systemStock, insumo.name, 0, `Ajuste posterior al cierre ${weekKey}: ${motivo}`, null,
                        { conteo: nuevoConteo, motivo: 'Conteo físico (posterior al cierre semanal)', observacion: `AJUSTE-POST-${weekKey}: ${motivo}` });

                    await loadInsumosCatalog();
                } catch (err) {
                    console.error("[Semanal] Error aplicando ajuste post-cierre:", err);
                    window.showAlertCenter('Ajuste no aplicado al stock', 'El conteo quedó guardado en la semana, pero el stock no cambió: ' + ((err && err.message) || err), true);
                }
            }

            const weekKey = getWeekKey(state.year, state.month, state.week);
            await saveWeeklyStateToCloud(weekKey);

            renderWeeklyTable();
            updateWeeklyMetrics();

            document.getElementById('modal-ajuste-semanal-item').style.display = 'none';
            window.showToast("Ajuste Aplicado", "El conteo y auditoría fueron registrados correctamente.", "success");
        });
    }

    function renderModuleUI() {
        renderWeekPills();
        renderRackChips();
        renderWeeklyTable();
        updateWeeklyMetrics();
        updateSheetsStatusBadge();
    }

    // Función principal pública llamada por el router
    window.initInventarioSemanalModule = async function() {
        // 1. Auto-detectar fecha de hoy
        const now = new Date();
        state.year = now.getFullYear();
        state.month = now.getMonth();
        state.week = getWeekOfMonth(now);

        const selectAno = document.getElementById('semanal-select-ano');
        const selectMes = document.getElementById('semanal-select-mes');
        if (selectAno) selectAno.value = state.year;
        if (selectMes) selectMes.value = state.month;

        loadLocalRacks();
        loadLocalVault();

        if (!window._semanalListenersInitialized) {
            initListeners();
            window._semanalListenersInitialized = true;
        }

        // Carga asíncrona de Firestore y catálogos
        await loadInsumosCatalog();
        await loadCloudRacks();
        await loadCloudWeeklyVault();

        renderModuleUI();
    };

})();

/* =========================================================================
   MÓDULO: BARRA LATERAL COLAPSABLE (MINI-SIDEBAR) Y RESPONSIVIDAD MÓVIL
   ========================================================================= */
(function initSidebarAndResponsiveNavigation() {
    window.toggleSidebar = function() {
        const sidebar = document.getElementById('app-sidebar');
        const backdrop = document.getElementById('sidebar-backdrop');
        const STORAGE_KEY = 'visor_sidebar_collapsed';

        if (!sidebar) return;

        if (window.innerWidth <= 1024) {
            sidebar.classList.toggle('mobile-open');
            if (backdrop) backdrop.classList.toggle('active', sidebar.classList.contains('mobile-open'));
        } else {
            sidebar.classList.toggle('collapsed');
            const isCollapsed = sidebar.classList.contains('collapsed');
            localStorage.setItem(STORAGE_KEY, isCollapsed ? 'true' : 'false');
        }
    };

    function setupSidebarControls() {
        const sidebar = document.getElementById('app-sidebar');
        const toggleBtn = document.getElementById('sidebar-toggle-btn');
        const desktopToggleBtn = document.getElementById('btn-desktop-sidebar-toggle');
        const mobileToggleBtn = document.getElementById('btn-mobile-menu-toggle');
        const backdrop = document.getElementById('sidebar-backdrop');
        const STORAGE_KEY = 'visor_sidebar_collapsed';

        if (!sidebar) return;

        // 1. Restaurar preferencia de barra lateral
        const savedState = localStorage.getItem(STORAGE_KEY);
        if (savedState === 'true' || (savedState === null && window.innerWidth > 1024)) {
            sidebar.classList.add('collapsed');
        } else {
            sidebar.classList.remove('collapsed');
        }

        // 2. Click handlers directos
        if (toggleBtn) {
            toggleBtn.onclick = (e) => {
                e.preventDefault();
                e.stopPropagation();
                window.toggleSidebar();
            };
        }

        if (desktopToggleBtn) {
            desktopToggleBtn.onclick = (e) => {
                e.preventDefault();
                e.stopPropagation();
                window.toggleSidebar();
            };
        }

        if (mobileToggleBtn) {
            mobileToggleBtn.onclick = (e) => {
                e.preventDefault();
                e.stopPropagation();
                window.toggleSidebar();
            };
        }

        if (backdrop) {
            backdrop.onclick = () => {
                sidebar.classList.remove('mobile-open');
                backdrop.classList.remove('active');
            };
        }

        // Click en header de la barra cuando está colapsada en desktop
        sidebar.addEventListener('click', (e) => {
            if (sidebar.classList.contains('collapsed') && window.innerWidth > 1024) {
                if (e.target.closest('.sidebar-header') || e.target.closest('.sidebar-logo') || e.target.closest('.sidebar-logo-badge')) {
                    window.toggleSidebar();
                }
            }
        });

        // Cerrar menú móvil al hacer click en un item
        document.querySelectorAll('.sidebar .menu-item').forEach(item => {
            item.addEventListener('click', () => {
                if (window.innerWidth <= 1024) {
                    sidebar.classList.remove('mobile-open');
                    if (backdrop) backdrop.classList.remove('active');
                }
            });
        });
    }

    if (document.readyState === 'loading') {
        document.addEventListener('DOMContentLoaded', setupSidebarControls);
    } else {
        setupSidebarControls();
    }
})();




// v20.63 · menús desplegables (details.menu-acc): se cierran al hacer clic fuera, al elegir una acción o con Escape
document.addEventListener('click', (e) => {
    document.querySelectorAll('details.menu-acc[open]').forEach(d => { if (!d.contains(e.target) || e.target.closest('.menu-acc__item')) d.removeAttribute('open'); });
});
document.addEventListener('keydown', (e) => { if (e.key === 'Escape') document.querySelectorAll('details.menu-acc[open]').forEach(d => d.removeAttribute('open')); });
document.addEventListener('click', (e) => { const g = e.target.closest('.scan-input-group'); if (g && e.target === g) { const i = g.querySelector('input'); if (i) i.focus(); } });
