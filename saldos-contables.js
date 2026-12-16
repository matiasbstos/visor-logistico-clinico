/* ==========================================================================
   SALDOS CONTABLES Y DISPONIBLES (v20.52)
   Complementa las Actas de entrega: lo entregado sin stock en sistema queda como "sobregiro".
     En sistema (quantity)  nunca baja de 0
     Saldo contable         = en sistema − sobregiro   (puede ser negativo)
     Disponible             = máx(0, en sistema − sobregiro)
   Cuando ingresa la OC/SDC (sube "en sistema") se CUADRA: se descuenta lo ya entregado y queda lo disponible.
   Informes: Excel (.xlsx, hojas Contable y Disponible; v21.329) y CSV como opción secundaria. Sin datos de pacientes.
   ========================================================================== */
(function (window, document) {
    'use strict';
    const fs = () => window.firebaseFirestore, db = () => window.firebaseDb;
    const esc = (s) => String(s == null ? '' : s).replace(/[&<>"']/g, c => ({ '&': '&amp;', '<': '&lt;', '>': '&gt;', '"': '&quot;', "'": '&#39;' }[c]));
    const num = (v) => Number(v) || 0;
    const toast = (t, m, k) => { if (typeof window.showToast === 'function') window.showToast(t, m, k || 'info'); };
    const usuario = () => { const a = window.firebaseAuth; return (a && a.currentUser && a.currentUser.email) || 'Usuario'; };
    const rolActual = (rolOverride) => String(rolOverride || (document.body && document.body.dataset && document.body.dataset.userRole) || (document.body && document.body.getAttribute && document.body.getAttribute('data-user-role')) || '').toLowerCase().trim();
    const esAdmin = (rolOverride) => ['admin', 'superadmin', 'administrador', 'global'].includes(rolActual(rolOverride));
    const limpiaId = (v) => String(v || '').replace(/[^A-Za-z0-9_-]/g, '').slice(0, 64);
    const nuevoIdMov = () => 'rsg-' + Date.now().toString(36) + '-' + Math.random().toString(36).slice(2, 8);
    const hoyISO = () => new Date().toISOString().slice(0, 10);
    const clp = (n) => '$' + Math.round(num(n)).toLocaleString('es-CL');

    let filas = [], soloPend = false, bodega = '', cargando = false, tab = 'disp', busq = '', cont = null, contCargando = false, contQ = '', libBodega = '', libLote = '', libTipo = '', asigMap = null;
    const desgAbiertos = new Set(), desgCeros = new Set();

    const esVigenteDoc = (d) => !!(d && !d.fusionadoEn && String(d.estado || '').toUpperCase() !== 'FUSIONADO' && String(d.status || '').toUpperCase() !== 'FUSIONADO');

    function fila(id, d) {
        const q = num(d.quantity), sg = num(d.sobregiro), pu = num(d.unitPrice);
        const contable = q - sg;
        const estado = sg > 0 ? (q > 0 ? 'LISTO' : 'SIN_RESPALDO') : (d.provisional ? 'PROVISIONAL' : 'OK');
        return { id, raw: d, nombre: d.name || '', bodega: d.location || '', codigoSAR: d.codigoSAR || '', q, sg, contable, disp: Math.max(0, contable), pu, valSg: sg * pu, valContable: contable * pu, valDisp: Math.max(0, contable) * pu, estado, codigo: String(d.codigoMP || ''), provisional: !!d.provisional, actas: (window.SAR_ActasEntrega && window.SAR_ActasEntrega.detalleDe ? window.SAR_ActasEntrega.detalleDe(d) : []) };
    }
    const actasTxt = (r) => (r.actas || []).map(a => `${a.acta} (${a.qty})`).join(', ');
    const ETIQ = { SIN_RESPALDO: 'Sin respaldo', LISTO: 'Listo para cuadrar', PROVISIONAL: 'Provisional', OK: 'OK' };

    async function cargar() {
        const f = fs(); cargando = true; pintar();
        try {
            const col = f.collection(db(), 'Insumos');
            const snap = await f.getDocs(f.query(col, f.limit(3000)));
            filas = []; snap.forEach(d => { const data = d.data(); if (esVigenteDoc(data)) filas.push(fila(d.id, data)); });
            filas.sort((a, b) => (b.sg - a.sg) || a.nombre.localeCompare(b.nombre, 'es'));
            if (window.__exmAsigMap) asigMap = window.__exmAsigMap;
            else if (window.SAR_Ubicar && typeof window.SAR_Ubicar.mapaAsignaciones === 'function') {
                asigMap = await window.SAR_Ubicar.mapaAsignaciones().catch(() => null);
                if (asigMap) window.__exmAsigMap = asigMap;
            }
        } catch (e) { toast('Saldos', 'No se pudieron cargar los saldos: ' + e.message, 'error'); filas = []; }
        cargando = false; pintar();
    }

    async function cuadrarUno(id, ref) {
        const f = fs(), A = window.SAR_ActasEntrega;
        if (!A || !A.cuadrar) throw new Error('Módulo de actas no disponible.');
        const insRef = f.doc(f.collection(db(), 'Insumos'), id), hist = f.doc(f.collection(db(), 'Historial_Movimientos'));
        return f.runTransaction(db(), async (tx) => {
            const sn = await tx.get(insRef); if (!sn.exists()) throw new Error('El insumo ya no existe.');
            const d = sn.data(), c = A.cuadrar(d);
            if (!(c.cuadrado > 0)) throw new Error('No hay nada que cuadrar (aún no ingresa stock al sistema).');
            const limite = num(d.criticalLimit || d.stock_minimo || 50);
            tx.update(insRef, { quantity: c.quantity, batches: c.batches, sobregiro: c.sobregiro, sobregiroDetalle: c.sobregiroDetalle, isCritical: c.quantity <= limite, updatedAt: f.serverTimestamp() });
            /* 4.325: registro único. Bodega real → CONSUMO (lo adeudado ya había salido con el acta). */
            const colaL = (c.usados || []).map(u => ({ lote: String(u.batch || 'S/L'), vence: u.expirationDate || '', rem: num(u.used) })).filter(u => u.rem > 0);
            let idxL = 0;
            const lotesPara = (qObj) => {
                let falta = num(qObj); const resL = [];
                while (falta > 0 && idxL < colaL.length) {
                    const u = colaL[idxL], toma = Math.min(falta, u.rem);
                    if (toma > 0) { resL.push({ lote: u.lote, vence: u.vence, q: toma }); u.rem -= toma; falta -= toma; }
                    if (u.rem <= 0) idxL++;
                }
                return resL;
            };
            c.cubiertas.forEach((cu, k) => {
                const lotesCu = lotesPara(cu.qty);
                window.SAR_Mov.registrar(tx, { ...(k === 0 ? { ref: hist } : {}), efecto: 'STOCK', insumoId: id, bodegaOrigen: String(d.location || '').trim() || 'Bodega Central', bodegaDestino: 'CONSUMO', documento: ref || '', insumoName: d.name || d.code || 'S/N', quantity: num(cu.qty), type: 'CUADRE_SOBREGIRO', delta: -num(cu.qty), user: usuario(), document: ref || '', batch: lotesCu.length === 1 ? lotesCu[0].lote : 'MULTI-LOTE', ...(lotesCu.length ? { lotes: lotesCu } : {}), idInsumoOrigen: id, observacion: `Cuadre del acta ${cu.acta}${ref ? ' con ' + ref : ''}: ${cu.qty} u. ya entregadas se descuentan del stock ingresado`, actaId: cu.acta });
            });
            return c;
        });
    }

    /**
     * v21.341: Rectificación atómica e idempotente de sobregiro histórico por conteo físico.
     * - Solo roles admin / superadmin.
     * - Idempotencia garantizada vía IDs deterministas `regsg-<idMov>` y (si Q1 !== Q0) `aju-<idMov>`.
     * - Pone sobregiro = 0 dejando quantity y batches[] en el stock físico real confirmado (cero lotes fantasma).
     */
    async function rectificarSobregiro(id, opc) {
        const o = opc || {};
        if (!esAdmin(o.rol)) {
            const err = new Error('Solo administradores (admin / superadmin) pueden rectificar sobregiros por conteo físico.');
            err.code = 'sar/permiso-denegado';
            throw err;
        }
        const docId = String(id || '').trim();
        if (!docId) throw new Error('Falta el ID de la ficha del insumo.');
        const motivo = String(o.motivo || '').trim();
        if (motivo.length < 10) throw new Error('El motivo es obligatorio y debe tener al menos 10 caracteres.');
        if (o.confirmadoConteo !== true) throw new Error('Debes confirmar el conteo físico en bodega antes de rectificar el sobregiro.');
        if (!window.SAR_Mov || typeof window.SAR_Mov.registrar !== 'function') throw new Error('El módulo de movimientos (SAR_Mov) no está disponible.');

        const f = o.f || fs(), D = o.db || db();
        if (!f || !D) throw new Error('Firestore no está disponible.');
        const idMov = limpiaId(o.idMov) || nuevoIdMov();
        const insRef = f.doc(f.collection(D, 'Insumos'), docId);
        const regRef = f.doc(f.collection(D, 'Historial_Movimientos'), 'regsg-' + idMov);
        const ajuRef = f.doc(f.collection(D, 'Historial_Movimientos'), 'aju-' + idMov);
        const audRef = f.doc(f.collection(D, 'Auditoria'), 'aud-regsg-' + idMov);

        // Pre-lectura fuera de la transacción de bultos LPN activos por si Q1 < Q0 requiere conciliación atómica
        let foliosConc = [];
        const B = window.SAR_Bultos;
        if (B && typeof B.buscarFoliosActivosParaConciliar === 'function') {
            try {
                const mapB = await B.buscarFoliosActivosParaConciliar(f, D, [docId]);
                foliosConc = Array.isArray(mapB && mapB[docId]) ? mapB[docId] : [];
            } catch (_) { foliosConc = []; }
        }

        return f.runTransaction(D, async (tx) => {
            // 1. Todas las lecturas primero (idempotencia por pre-lectura de regsg-<idMov>)
            const regSnap = await tx.get(regRef);
            if (regSnap.exists()) {
                const prev = regSnap.data() || {};
                return {
                    idempotente: true,
                    yaAplicado: true,
                    idMov,
                    regMovId: regRef.id,
                    sobregiroSaldado: num(prev.sobregiroSaldado != null ? prev.sobregiroSaldado : prev.quantity),
                    stockAntes: num(prev.saldoAntes),
                    stockDespues: num(prev.saldoDespues)
                };
            }
            const insSnap = await tx.get(insRef);
            if (!insSnap.exists()) throw new Error('La ficha del insumo ya no existe.');
            const d = insSnap.data() || {};
            if (!esVigenteDoc(d)) throw new Error('Esta ficha fue fusionada y no admite rectificación.');

            const concBultosW = (foliosConc.length && B && typeof B.leerCajasConciliacionTx === 'function')
                ? await B.leerCajasConciliacionTx(tx, f, D, foliosConc)
                : null;

            const Q0 = Math.max(0, num(d.quantity));
            const SG = Math.max(0, num(d.sobregiro));
            const R = Math.max(0, num(d.reservado));
            if (!(SG > 0)) throw new Error('Esta ficha ya no tiene sobregiro pendiente por rectificar.');
            if (o.esperadoSobregiro != null && num(o.esperadoSobregiro) !== SG) {
                throw new Error(`El sobregiro cambió (${num(o.esperadoSobregiro)} → ${SG} u.) mientras confirmabas; actualiza y vuelve a revisar.`);
            }

            let QF = o.stockFisicoReal == null ? (Q0 + R) : Number(o.stockFisicoReal);
            if (!Number.isFinite(QF) || QF < 0 || Math.floor(QF) !== QF) {
                throw new Error('El stock físico real confirmado debe ser un número entero mayor o igual a 0.');
            }
            if (QF < R) {
                const err = new Error(`Hay ${R} u. reservadas por actas por confirmar en bodega: el stock físico real no puede ser menor a ${R} u.`);
                err.code = 'sar/stock-reservado';
                err.disponible = Q0;
                err.reservado = R;
                throw err;
            }
            const Q1 = QF - R;
            const deltaQ = Q1 - Q0;

            if (deltaQ < 0 && window.SAR_Reservas && typeof window.SAR_Reservas.validarConsumoContraReserva === 'function') {
                window.SAR_Reservas.validarConsumoContraReserva({ ...d, sobregiro: 0 }, Math.abs(deltaQ), {
                    operacion: 'rectificar sobregiro por conteo físico',
                    nombre: d.name || docId
                });
            }

            // 2. Ajuste de lotes SOLO cuando Q1 !== Q0 (sin crear lotes fantasma)
            const lotesAct = (Array.isArray(d.batches) && d.batches.length)
                ? d.batches.map(b => ({ ...b, batch: String(b.batch || 'S/L'), quantity: num(b.quantity), expirationDate: String(b.expirationDate || '') }))
                : (Q0 > 0 ? [{ batch: String(d.batch || 'S/L'), quantity: Q0, expirationDate: String(d.expirationDate || '') }] : []);
            let lotesFinales = lotesAct;
            const lotesAfectados = [];
            let bultosConciliados = [];

            if (deltaQ < 0) {
                const bajar = Math.abs(deltaQ);
                const lotePref = String(o.lote || '').trim().toUpperCase();
                if (lotePref) {
                    const idx = lotesAct.findIndex(b => String(b.batch || 'S/L').trim().toUpperCase() === lotePref && num(b.quantity) >= bajar);
                    if (idx < 0) throw new Error(`El lote ${o.lote} no tiene ${bajar} u. disponibles para descontar.`);
                    lotesAct[idx].quantity = num(lotesAct[idx].quantity) - bajar;
                    lotesAfectados.push({ lote: lotesAct[idx].batch, vence: lotesAct[idx].expirationDate || '', q: bajar });
                    lotesFinales = lotesAct.filter(b => num(b.quantity) > 0);
                } else {
                    const ord = lotesAct.slice().sort((a, b) => String(a.expirationDate || '9999-12-31').localeCompare(String(b.expirationDate || '9999-12-31')));
                    let falta = bajar;
                    for (const lt of ord) {
                        if (falta <= 0) break;
                        const toma = Math.min(falta, num(lt.quantity));
                        if (toma > 0) {
                            lt.quantity = num(lt.quantity) - toma;
                            lotesAfectados.push({ lote: lt.batch, vence: lt.expirationDate || '', q: toma });
                            falta -= toma;
                        }
                    }
                    if (falta > 0) throw new Error('No hay suficiente stock en los lotes para aplicar la rebaja física.');
                    lotesFinales = ord.filter(b => num(b.quantity) > 0);
                }
            } else if (deltaQ > 0) {
                const loteSum = String(o.lote || '').trim() || (lotesAct[0] && lotesAct[0].batch) || '';
                if (!loteSum) throw new Error('Para sumar stock físico real debes indicar el lote real del producto (no se crean lotes fantasma).');
                const venceSum = String(o.vence || '').trim();
                const idx = lotesAct.findIndex(b => String(b.batch || 'S/L').trim().toUpperCase() === loteSum.toUpperCase() && (!venceSum || String(b.expirationDate || '') === venceSum));
                if (idx >= 0) {
                    lotesAct[idx].quantity = num(lotesAct[idx].quantity) + deltaQ;
                    lotesAfectados.push({ lote: lotesAct[idx].batch, vence: lotesAct[idx].expirationDate || '', q: deltaQ });
                } else {
                    lotesAct.push({ batch: loteSum, quantity: deltaQ, expirationDate: venceSum, fechaIngreso: hoyISO() });
                    lotesAfectados.push({ lote: loteSum, vence: venceSum, q: deltaQ });
                }
                lotesFinales = lotesAct.filter(b => num(b.quantity) > 0);
            }

            const bodegaReal = String(d.location || d.bodegaNombre || '').trim() || 'Bodega Central';
            const detSg = (Array.isArray(d.sobregiroDetalle) ? d.sobregiroDetalle : []).filter(s => num(s.qty) > 0);
            const actasRef = detSg.map(s => s.acta).filter(Boolean).join(', ');
            const codRect = String(o.codigoRectificacion || ('RSG-' + idMov.slice(-8).toUpperCase()));
            const ahoraISO = new Date().toISOString();
            const por = usuario();
            const histReg = (Array.isArray(d.sobregiroRegularizado) ? d.sobregiroRegularizado : []).concat([{
                qty: SG,
                stockAntes: Q0,
                stockDespues: Q1,
                stockFisicoConfirmado: QF,
                actas: detSg.map(s => ({ acta: s.acta, qty: num(s.qty) })),
                motivo: motivo.slice(0, 400),
                por,
                en: ahoraISO,
                idMov
            }]).slice(-20);

            const upd = {
                sobregiro: 0,
                sobregiroDetalle: [],
                sobregiroRegularizado: histReg,
                updatedAt: f.serverTimestamp()
            };
            if (deltaQ !== 0) {
                const limite = num(d.criticalLimit || d.stock_minimo || 50);
                const prox = lotesFinales[0] || null;
                upd.quantity = Q1;
                upd.batches = lotesFinales;
                upd.batch = prox ? prox.batch : '';
                upd.expirationDate = prox ? (prox.expirationDate || 'N/A') : 'N/A';
                upd.isCritical = Q1 <= limite;
            }
            tx.update(insRef, upd);

            // 3. Conciliación atómica de bultos LPN si el conteo físico redujo stock de algún lote
            if (concBultosW && deltaQ < 0 && lotesAfectados.length) {
                const dem = [], vistos = new Set();
                lotesAfectados.forEach(u => {
                    const lt = String(u.lote || 'S/L').trim().toUpperCase() || 'S/L';
                    if (vistos.has(lt)) return;
                    vistos.add(lt);
                    const stockLoteDesp = lotesFinales.filter(bt => (String(bt.batch || 'S/L').trim().toUpperCase() || 'S/L') === lt).reduce((s, bt) => s + num(bt.quantity), 0);
                    dem.push({ insumoId: docId, bodega: bodegaReal, lote: lt, stockFisicoFinal: stockLoteDesp + R, preferidos: Array.isArray(o.cajas) ? o.cajas : [] });
                });
                if (dem.length) bultosConciliados = concBultosW(dem, { ref: codRect, motivo: 'Rectificación de sobregiro por conteo físico' });
            }

            // 4. Asiento AJUSTE_CRITICO solo si el stock físico difiere de Q0 (cuadre exacto por lote)
            if (deltaQ !== 0) {
                window.SAR_Mov.registrar(tx, {
                    ref: ajuRef,
                    type: 'AJUSTE_CRITICO',
                    efecto: 'STOCK',
                    insumoId: docId,
                    idInsumoOrigen: docId,
                    insumoName: d.name || d.code || 'S/N',
                    ...(d.codigoSAR && d.codigoSAR !== '#N/A' ? { codigoSAR: d.codigoSAR } : {}),
                    bodega: bodegaReal,
                    delta: deltaQ,
                    quantity: Math.abs(deltaQ),
                    ...window.SAR_Mov.extremos(deltaQ, bodegaReal, 'AJUSTE'),
                    batch: lotesAfectados.length === 1 ? lotesAfectados[0].lote : 'MULTI-LOTE',
                    lotes: lotesAfectados,
                    saldoAntes: Q0,
                    saldoDespues: Q1,
                    document: codRect,
                    documento: codRect,
                    motivo: 'Rectificación de sobregiro por conteo físico',
                    observacion: `${motivo} · Ajuste físico confirmado: ${Q0} → ${Q1} u. en sistema (${QF} u. físicas).`,
                    user: por,
                    idMov
                });
            }

            // 5. Asiento inmutable REGULARIZA_SOBREGIRO (salda sobregiro a 0; Kardex recupera +SG en Contable Global/Bodega)
            window.SAR_Mov.registrar(tx, {
                ref: regRef,
                type: 'REGULARIZA_SOBREGIRO',
                efecto: 'INFO',
                insumoId: docId,
                idInsumoOrigen: docId,
                insumoName: d.name || d.code || 'S/N',
                ...(d.codigoSAR && d.codigoSAR !== '#N/A' ? { codigoSAR: d.codigoSAR } : {}),
                bodega: bodegaReal,
                bodegaOrigen: 'AJUSTE',
                bodegaDestino: bodegaReal,
                delta: 0,
                quantity: SG,
                sobregiroSaldado: SG,
                batch: 'N/A',
                saldoAntes: Q1 - SG,
                saldoDespues: Q1,
                document: actasRef || codRect,
                documento: codRect,
                motivo: 'Rectificación de sobregiro por conteo físico',
                observacion: `${motivo} · Sobregiro saldado: ${SG} u.${detSg.length ? ` (actas: ${detSg.map(s => `${s.acta} (${num(s.qty)})`).join(', ')})` : ''}. Stock físico confirmado: ${QF} u. (en sistema: ${Q1} u.${R ? `, reservado: ${R} u.` : ''}).`,
                user: por,
                idMov
            });

            // 6. Respaldo en colección Auditoria dentro de la misma transacción
            tx.set(audRef, {
                code: codRect,
                user: por,
                item: d.name || d.code || docId,
                insumoId: docId,
                bodega: bodegaReal,
                action: `RECTIFICACION_SOBREGIRO (${SG} u. saldadas; stock sistema ${Q0} → ${Q1} u.)`,
                justification: motivo.slice(0, 1000),
                sobregiroSaldado: SG,
                stockAntes: Q0,
                stockDespues: Q1,
                stockFisicoConfirmado: QF,
                idMov,
                date: f.serverTimestamp()
            });

            return {
                idempotente: false,
                yaAplicado: false,
                idMov,
                codigoRectificacion: codRect,
                regMovId: regRef.id,
                ajuMovId: deltaQ !== 0 ? ajuRef.id : null,
                sobregiroSaldado: SG,
                stockAntes: Q0,
                stockDespues: Q1,
                stockFisicoConfirmado: QF,
                deltaStock: deltaQ,
                bultosConciliados
            };
        });
    }

    /** Modal controlado de rectificación de sobregiro por conteo físico (admin / superadmin, sin emojis). */
    async function abrirModalRectificarSobregiro(params) {
        const p = params || {};
        if (!esAdmin()) {
            toast('Acceso restringido', 'Solo administradores pueden rectificar sobregiros por conteo físico.', 'warning');
            return null;
        }
        const docId = String(p.docId || p.id || '').trim();
        if (!docId) return null;
        let d = p.docData || null;
        try {
            const f = fs(), D = db();
            if (f && D && f.getDoc) {
                const sn = await f.getDoc(f.doc(f.collection(D, 'Insumos'), docId));
                if (sn.exists()) d = sn.data();
            }
        } catch (_) { /* usa docData en memoria si existe */ }
        if (!d) { toast('Rectificar sobregiro', 'No se encontró la ficha del insumo.', 'error'); return null; }

        const Q0 = Math.max(0, num(d.quantity));
        const SG = Math.max(0, num(d.sobregiro));
        const R = Math.max(0, num(d.reservado));
        if (!(SG > 0)) { toast('Sin sobregiro', 'Esta ficha ya no tiene sobregiro pendiente.', 'info'); return null; }

        const bodegaTxt = String(d.location || d.bodegaNombre || p.bodega || 'Bodega Central').trim();
        const nomTxt = String(d.name || p.nombre || 'Insumo').trim();
        const sarTxt = d.codigoSAR && d.codigoSAR !== '#N/A' ? String(d.codigoSAR).trim() : '';
        const detSg = (Array.isArray(d.sobregiroDetalle) ? d.sobregiroDetalle : []).filter(s => num(s.qty) > 0);
        const lotesAct = (Array.isArray(d.batches) && d.batches.length)
            ? d.batches.filter(b => num(b.quantity) > 0)
            : (Q0 > 0 ? [{ batch: d.batch || 'S/L', quantity: Q0, expirationDate: d.expirationDate || '' }] : []);
        const idMovFijo = nuevoIdMov();

        const prevModal = document.getElementById('modal-rectificar-sobregiro');
        if (prevModal) prevModal.remove();

        const actasSgTxt = detSg.map(s => `${s.acta} (${num(s.qty)})`).join(', ');
        const lotesSgTxt = lotesAct.map(b => `${b.batch || 'S/L'} (${num(b.quantity)} u.)`).join(' · ');

        return new Promise((resolve) => {
            const ov = document.createElement('div');
            ov.id = 'modal-rectificar-sobregiro';
            ov.className = 'res-modal-overlay';
            ov.setAttribute('role', 'dialog');
            ov.setAttribute('aria-modal', 'true');
            ov.innerHTML = `<div class="res-modal-box" style="max-width:580px;">
              <div class="res-modal-head">
                <div>
                  <h3>Rectificar sobregiro por conteo físico</h3>
                  <p class="res-modal-sub">${esc(nomTxt)}${sarTxt ? ' · ' + esc(sarTxt) : ''} · ${esc(bodegaTxt)}</p>
                </div>
                <button type="button" class="btn btn-icon rsg-cerrar" aria-label="Cerrar"><i class="ph ph-x"></i></button>
              </div>
              <div class="res-modal-body">
                <div class="res-modal-resumen">
                  <div>En sistema actual: <b>${Number(Q0)} u.</b>${R > 0 ? ` · Reservado por actas: <b>${Number(R)} u.</b> (Físico actual: <b>${Number(Q0 + R)} u.</b>)` : ''}</div>
                  <div>Sobregiro histórico a saldar: <b>${Number(SG)} u.</b>${actasSgTxt ? ' · Actas: ' + esc(actasSgTxt) : ''}</div>
                  <div>Lotes vigentes en ficha: ${lotesSgTxt ? esc(lotesSgTxt) : 'Sin lotes con stock'}</div>
                </div>
                <div style="display:grid;gap:10px;margin-top:12px;">
                  <label class="bu-l">Stock físico real confirmado en bodega (unidades)
                    <input id="rsg-fisico" type="number" min="${Number(R)}" step="1" class="form-control" value="${Number(Q0 + R)}" inputmode="numeric">
                    <small id="rsg-delta-hint">Igual al stock actual en bodega: se saldará el sobregiro (${Number(SG)} u.) sin alterar lotes ni cantidades.</small>
                  </label>
                  <div id="rsg-lote-extra" hidden style="display:grid;grid-template-columns:1fr 1fr;gap:8px;">
                    <label class="bu-l">Lote real para el sobrante
                      <input id="rsg-lote" type="text" class="form-control" value="${esc(lotesAct[0] ? lotesAct[0].batch : '')}" placeholder="Ej. LOTE-2026A" maxlength="60">
                    </label>
                    <label class="bu-l">Vencimiento del lote (opcional)
                      <input id="rsg-vence" type="date" class="form-control" value="${esc(lotesAct[0] && /^\d{4}-\d{2}-\d{2}/.test(lotesAct[0].expirationDate || '') ? lotesAct[0].expirationDate.slice(0, 10) : '')}">
                    </label>
                  </div>
                  <label class="bu-l">Motivo obligatorio (mín. 10 caracteres)
                    <textarea id="rsg-motivo" class="form-control" rows="2" maxlength="400" placeholder="Ej. Conteo físico confirmado en bodega; sobregiro histórico sin OC ni guía pendiente por ingresar."></textarea>
                  </label>
                  <label class="bu-chk">
                    <input type="checkbox" id="rsg-conf"> Confirmo conteo físico realizado en bodega y que no existe OC/guía pendiente por ingresar.
                  </label>
                </div>
                <div style="display:flex;justify-content:flex-end;gap:8px;margin-top:14px;">
                  <button type="button" class="btn btn-outline rsg-cerrar">Cancelar</button>
                  <button type="button" class="btn btn-primary" id="rsg-ok" disabled>Confirmar rectificación</button>
                </div>
              </div>
            </div>`;
            document.body.appendChild(ov);

            let terminado = false;
            const cerrar = (val) => { if (terminado) return; terminado = true; ov.remove(); resolve(val); };
            ov.addEventListener('click', (e) => { if (e.target === ov || e.target.closest('.rsg-cerrar')) cerrar(null); });

            const inpF = ov.querySelector('#rsg-fisico');
            const hint = ov.querySelector('#rsg-delta-hint');
            const boxLote = ov.querySelector('#rsg-lote-extra');
            const inpLote = ov.querySelector('#rsg-lote');
            const inpVence = ov.querySelector('#rsg-vence');
            const inpMot = ov.querySelector('#rsg-motivo');
            const chkConf = ov.querySelector('#rsg-conf');
            const btnOk = ov.querySelector('#rsg-ok');

            const validar = () => {
                const qf = Number(inpF.value);
                const validoNum = Number.isFinite(qf) && qf >= R && Math.floor(qf) === qf;
                const q1 = validoNum ? (qf - R) : Q0;
                const dq = q1 - Q0;
                if (dq > 0) {
                    boxLote.hidden = false;
                    hint.textContent = `Se sumarán +${dq} u. al lote indicado y se saldarán ${SG} u. de sobregiro (Contable final: ${q1} u.).`;
                } else if (dq < 0) {
                    boxLote.hidden = true;
                    hint.textContent = `Se descontarán ${Math.abs(dq)} u. por FEFO (conciliando bultos LPN) y se saldarán ${SG} u. de sobregiro (Contable final: ${q1} u.).`;
                } else {
                    boxLote.hidden = true;
                    hint.textContent = `Igual al stock actual en bodega: se saldará el sobregiro (${SG} u.) sin alterar lotes ni cantidades (Contable final: ${Q0} u.).`;
                }
                const motOk = String(inpMot.value || '').trim().length >= 10;
                const loteOk = dq <= 0 || String(inpLote.value || '').trim().length > 0;
                btnOk.disabled = !(validoNum && motOk && loteOk && chkConf.checked);
            };
            [inpF, inpLote, inpMot, chkConf].forEach(el => { if (el) el.addEventListener('input', validar); if (el) el.addEventListener('change', validar); });
            validar();

            btnOk.addEventListener('click', async () => {
                if (btnOk.disabled) return;
                btnOk.disabled = true;
                try {
                    const res = await rectificarSobregiro(docId, {
                        stockFisicoReal: Math.floor(Number(inpF.value)),
                        motivo: String(inpMot.value || '').trim(),
                        confirmadoConteo: true,
                        lote: String(inpLote.value || '').trim(),
                        vence: String(inpVence.value || '').trim(),
                        esperadoSobregiro: SG,
                        idMov: idMovFijo
                    });
                    toast('Sobregiro rectificado', `${nomTxt} (${bodegaTxt}): ${res.sobregiroSaldado} u. saldadas · Contable final ${res.stockDespues} u.`, 'success');
                    if (typeof window.dispatchEvent === 'function' && typeof window.CustomEvent === 'function') {
                        window.dispatchEvent(new window.CustomEvent('sar:reservas-actualizadas', { detail: { insumoId: docId } }));
                    }
                    if (typeof p.onDone === 'function') await p.onDone(res);
                    cerrar(res);
                } catch (e) {
                    toast('No se rectificó el sobregiro', (e && e.message) || String(e), 'error');
                    validar();
                }
            });
        });
    }

    function csv(tipo, extra) {
        const filasX = (extra && extra.filas) || filas, recepciones = (extra && extra.recs) || [];
        const cab = tipo === 'contable'
            ? ['Insumo', 'ID producto', 'Bodega', 'En sistema', 'Sobregiro', 'Saldo contable', 'Precio unitario', 'Valor contable', 'Estado', 'Actas con sobregiro (unidades)']
            : ['Insumo', 'ID producto', 'Bodega', 'En sistema', 'Sobregiro', 'Disponible', 'Precio unitario', 'Valor disponible', 'Estado', 'Actas con sobregiro (unidades)'];
        const celda = (v) => { let t = String(v == null ? '' : v); if (typeof v !== 'number' && /^[=+\-@\t\r]/.test(t)) t = "'" + t; return /[;"\n]/.test(t) ? '"' + t.replace(/"/g, '""') + '"' : t; };   /* v21.281: neutraliza fórmulas */
        const l = filasX.map(r => tipo === 'contable'
            ? [r.nombre, r.codigo, r.bodega, r.q, r.sg, r.contable, r.pu, r.valContable, ETIQ[r.estado], actasTxt(r)]
            : [r.nombre, r.codigo, r.bodega, r.q, r.sg, r.disp, r.pu, r.valDisp, ETIQ[r.estado], actasTxt(r)]);
        const tot = tipo === 'contable' ? ['TOTAL', '', '', '', filasX.reduce((s, r) => s + r.sg, 0), filasX.reduce((s, r) => s + r.contable, 0), '', filasX.reduce((s, r) => s + r.valContable, 0), '', ''] : ['TOTAL', '', '', '', filasX.reduce((s, r) => s + r.sg, 0), filasX.reduce((s, r) => s + r.disp, 0), '', filasX.reduce((s, r) => s + r.valDisp, 0), '', ''];
        const rec = recepciones.length ? [[], ['RECEPCIONES DE ORDEN DE COMPRA'], ['ID recepción', 'Orden', 'Fecha', 'Hora', 'Guía', 'Bodega', 'Producto', 'Unidades', 'Lote', 'Vence', 'Registró', 'Estado', 'Recepción conforme'],
            ...recepciones.flatMap(x => (x.detalle || []).map(d => [x.recId, x.numeroOC, x.fecha, x.hora || '', x.guia || '', x.bodega || '', d.insumoName || d.descripcion, d.cantidad, d.lote || 'S/L', d.vence || 'N/A', x.usuario || '', x.anulada ? 'ANULADA' : '', x.tipoConforme || '']))] : [];
        const porRec = (extra && extra.porRecibir) || [], grp = (extra && extra.grupos) || [];
        const secRec = porRec.length ? [[], ['PENDIENTE DE RECIBIR (órdenes abiertas con mercadería por llegar)'], ['Orden', 'Proveedor', 'Producto', 'ID producto', 'Pedido', 'Recibido', 'Falta recibir', 'Tipo'], ...porRec.flatMap(o => o.lineas.map(l => [o.numeroOC, o.proveedor, l.producto, l.codigoMP, l.pedido, l.recibido, l.pendiente, o.parcial ? 'Recepción parcial' : 'Sin recibir']))] : [];
        const secEnt = grp.length ? [[], ['PENDIENTE DE ENTREGA A CENTROS (según actas de entrega)'], ['Centro', 'Producto', 'ID producto', 'Pendiente', 'Disponible en stock', 'Se puede entregar'], ...grp.flatMap(g => g.items.map(p => [g.centro, p.nombre, p.codigo || '', p.pendiente, p.disponible, p.entregable]))] : [];
        const sols = (extra && extra.solicitudes) || [], S = window.SAR_Solicitudes;
        const secSol = sols.length && S ? [[], ['SOLICITUDES DE INSUMOS'], S.CAB_INFORME, ...S.filasInforme(sols), [], ['COMPROMETIDO POR SOLICITUDES (confirmado y no entregado)'], ['Producto', 'Bodega', 'Comprometido', 'Solicitudes'], ...S.comprometido(sols).map(c => [c.nombre, c.bodega, c.qty, c.sols.join(', ')])] : [];
        return '﻿' + [cab, ...l, tot, ...rec, ...secRec, ...secEnt, ...secSol].map(x => x.map(celda).join(';')).join('\r\n');
    }
    /* v21.329 (4.360): los datos del informe se juntan una vez; salen en Excel (.xlsx, hojas «Contable» y «Disponible», con
       subtotal por bodega y total, vía SAR_Informes.libroSemanal) o en CSV como opción secundaria. */
    async function datosInforme() {
        const f = fs();
        // El informe lleva TODO el stock (no solo lo con sobregiro) y las recepciones de OC.
        const sn = await f.getDocs(f.query(f.collection(db(), 'Insumos'), f.limit(3000)));
        const todas = []; sn.forEach(d => { const data = d.data(); if (esVigenteDoc(data)) todas.push(fila(d.id, data)); });
        todas.sort((a, b) => a.bodega.localeCompare(b.bodega, 'es') || a.nombre.localeCompare(b.nombre, 'es'));
        if (recs == null) await cargarRec();
        let porRecibir = [], grupos = []; try { if (window.SAR_Pendientes) { const dd = await window.SAR_Pendientes.datos(); porRecibir = dd.porRecibir; grupos = dd.grupos; } } catch (e) { /* el informe sale sin estas secciones */ }
        return { filas: todas, recs: recs || [], porRecibir, grupos };
    }
    async function descargar(tipo, formato) {
        try {
            const dd = await datosInforme();
            if (!dd.filas.length && !dd.recs.length) { toast('Informe', 'No hay datos para exportar.', 'warning'); return; }
            const hoy = new Date().toISOString().slice(0, 10);
            if (formato === 'xlsx') {
                if (!window.SAR_Informes || !window.XLSX) { toast('Informe', 'El generador de Excel aún no carga. Intenta de nuevo en unos segundos o descarga el CSV.', 'warning'); return; }
                window.SAR_Informes.descargarXlsx(dd, `Contable_y_disponible_${hoy}.xlsx`); toast('Informe', 'Excel descargado: hojas «Contable» y «Disponible».', 'success'); return;
            }
            const a = document.createElement('a'); a.href = URL.createObjectURL(new Blob([csv(tipo, { ...dd, solicitudes: window.SAR_Solicitudes ? await window.SAR_Solicitudes.leerTodas().catch(() => []) : [] })], { type: 'text/csv;charset=utf-8' }));
            a.download = `Informe_${tipo}_${hoy}.csv`; document.body.appendChild(a); a.click(); setTimeout(() => { URL.revokeObjectURL(a.href); a.remove(); }, 500);
        } catch (e) { toast('Informe', 'No se pudo generar: ' + e.message, 'error'); }
    }

    // ---- seguimiento por ID de acta ----
    let segId = '', seg = null, segCargando = false;
    async function seguir() {
        const f = fs(); seg = null;
        if (!segId) { pintar(); return; }
        segCargando = true; pintar();
        try {
            if (/^RCO-\d{4}-\d{4,6}$/.test(segId) && window.SAR_OxiFacturacion && window.SAR_OxiFacturacion.buscarActaRCO) {
                const res = await window.SAR_OxiFacturacion.buscarActaRCO(segId);
                seg = !res || res.vacio ? { vacio: true } : { rco: res };
            } else {
                const aq = await f.getDocs(f.query(f.collection(db(), 'Actas_Entrega'), f.where('numero', '==', segId), f.limit(1)));
                if (aq.empty) { seg = { vacio: true }; }
                else {
                    const acta = aq.docs[0].data(); const ins = {};
                    for (const it of acta.items || []) { try { const sn = await f.getDoc(f.doc(f.collection(db(), 'Insumos'), it.id)); if (sn.exists()) ins[it.id] = sn.data(); } catch (e) { /* sin permiso o borrado */ } }
                    const hq = await f.getDocs(f.query(f.collection(db(), 'Historial_Movimientos'), f.where('actaId', '==', segId), f.limit(200)));
                    const movs = []; hq.forEach(d => { const m = d.data(); const t = m.date && m.date.toDate ? m.date.toDate().getTime() : (Date.parse(m.date) || 0); movs.push({ ...m, _t: t }); });
                    movs.sort((a, b) => a._t - b._t);
                    seg = { acta, ins, movs };
                }
            }
        } catch (e) { toast('Seguimiento', 'No se pudo buscar: ' + e.message, 'error'); seg = null; }
        segCargando = false; pintar();
    }
    const TIPOS = { PRESTAMO_OTORGADO: 'Préstamo (por devolver)', ANULACION_PRESTAMO: 'Anulación del préstamo', ENTREGA_ACTA: 'Entrega', CUADRE_SOBREGIRO: 'Cuadre de sobregiro', ANULACION_ACTA: 'Anulación', EDICION_ACTA: 'Edición del acta', ACTA_PRUEBA: 'Acta de prueba', ANULACION_RECEPCION: 'Anulación de recepción', CONSUMO_UBICACION: 'Consumo en el punto de uso' };
    const fh = (m) => m._t ? new Date(m._t).toLocaleString('es-CL') : '';
    function itemsSeg() {
        return (seg.acta.items || []).map(it => {
            const d = seg.ins[it.id] || {}; const det = (window.SAR_ActasEntrega && d ? window.SAR_ActasEntrega.detalleDe(d) : []);
            const pend = seg.acta.estado === 'ANULADA' ? 0 : det.filter(x => x.acta === seg.acta.numero).reduce((t, x) => t + x.qty, 0);
            const sin = num(it.sinRespaldo), cubierto = seg.acta.estado === 'ANULADA' ? 0 : Math.max(0, sin - pend);
            return { nombre: it.nombre, entregado: num(it.cantidad), conRespaldo: num(it.cantidad) - sin, sin, cubierto, pend, enSistema: num(d.quantity), sobregiroInsumo: num(d.sobregiro) };
        });
    }
    function segHtml() {
        if (segCargando) return '<p class="act-hint">Buscando…</p>';
        if (!seg) return '';
        if (seg.vacio) return `<p class="act-err" style="padding-left:0">No existe el acta ${esc(segId)}.</p>`;
        if (seg.rco) {
            const r = seg.rco, f = r.factura, rc = f.recepcionConforme || {}, pv = r.proveedor;
            return `<div class="seg-cab"><b>${esc(r.correlativo)}</b> · RC ${esc(rc.tipoRecepcion || 'PARCIAL')} · ${esc(pv ? pv.razonSocial : '—')} (${esc(pv ? pv.rut : '—')}) · OC ${esc(f.numeroOC || '—')} · ${esc(f.tipoDocumento === 'GUIA_DESPACHO' ? 'Guía' : 'Factura')} ${esc(f.folio)} · Fecha RC ${esc(rc.fecha || '—')} · Total ${clp(f.totalBruto)}<span class="sal-e sal-e--LISTO">Oxígeno RC</span></div>
            <h4 class="act-h4">Movimientos contables</h4>
            ${r.movimientos.length ? `<ul class="seg-mov">${r.movimientos.map(m => `<li><b>${esc(m.type)}</b> · ${esc(m.observacion || '')}<span>${esc(m._fechaTxt || '')} · ${esc(m.user || '')}</span></li>`).join('')}</ul>` : '<p class="act-hint">Sin movimientos adicionales.</p>'}`;
        }
        const a = seg.acta, its = itemsSeg(), pend = its.reduce((t, x) => t + x.pend, 0);
        const estado = a.estado === 'ANULADA' ? 'ANULADA' : !a.conSobregiro ? 'Entregada con respaldo' : pend > 0 ? `Sobregiro pendiente: ${pend} u.` : 'Cuadrada';
        return `<div class="seg-cab"><b>${esc(a.numero)}</b> · ${esc(a.centro)} · ${esc(a.fecha)} · ${esc(a.bodegaOrigen)} · ${esc(a.creadoPor || '')}<span class="sal-e sal-e--${a.estado === 'ANULADA' ? 'SIN_RESPALDO' : pend > 0 ? 'PROVISIONAL' : 'LISTO'}">${esc(estado)}</span></div>
        <div class="sal-tabla"><div class="sal-fila sal-cab seg-f"><span>Insumo</span><span>Entregado</span><span>Con respaldo</span><span>Sin respaldo</span><span>Cuadrado</span><span>Pendiente</span></div>
        ${its.map(x => `<div class="sal-fila seg-f"><span class="sal-n">${esc(x.nombre)}</span><span>${x.entregado}</span><span>${x.conRespaldo}</span><span class="${x.sin ? 'act-sin' : ''}">${x.sin}</span><span>${x.cubierto}</span><span class="${x.pend ? 'act-sin' : ''}">${x.pend}</span></div>`).join('')}</div>
        <h4 class="act-h4">Movimientos</h4>
        ${seg.movs.length ? `<ul class="seg-mov">${seg.movs.map(m => `<li><b>${esc(TIPOS[m.type] || m.type)}</b> · ${esc(m.insumoName || '')} · ${num(m.quantity)} u.<span>${esc(fh(m))} · ${esc(m.user || '')}${m.document && m.type === 'CUADRE_SOBREGIRO' ? ' · ref. ' + esc(m.document) : ''}</span>${m.observacion ? `<small>${esc(m.observacion)}</small>` : ''}</li>`).join('')}</ul>` : '<p class="act-hint">Sin movimientos registrados.</p>'}`;
    }
    function descargarSeg() {
        if (!seg || !seg.acta) return;
        const celda = (v) => { let t = String(v == null ? '' : v); if (typeof v !== 'number' && /^[=+\-@\t\r]/.test(t)) t = "'" + t; return /[;"\n]/.test(t) ? '"' + t.replace(/"/g, '""') + '"' : t; };   /* v21.281: neutraliza fórmulas */
        const its = itemsSeg();
        const filasCsv = [[`Seguimiento del acta ${seg.acta.numero}`, seg.acta.centro, seg.acta.fecha, seg.acta.bodegaOrigen, seg.acta.estado], [], ['Insumo', 'Entregado', 'Con respaldo', 'Sin respaldo', 'Cuadrado', 'Pendiente (sobregiro)', 'En sistema hoy'], ...its.map(x => [x.nombre, x.entregado, x.conRespaldo, x.sin, x.cubierto, x.pend, x.enSistema]), [], ['Fecha', 'Movimiento', 'Insumo', 'Cantidad', 'Usuario', 'Referencia', 'Detalle'], ...seg.movs.map(m => [fh(m), TIPOS[m.type] || m.type, m.insumoName || '', num(m.quantity), m.user || '', m.type === 'CUADRE_SOBREGIRO' ? (m.document || '') : '', m.observacion || ''])];
        const a = document.createElement('a'); a.href = URL.createObjectURL(new Blob(['\ufeff' + filasCsv.map(x => x.map(celda).join(';')).join('\r\n')], { type: 'text/csv;charset=utf-8' }));
        a.download = `Seguimiento_${seg.acta.numero}.csv`; document.body.appendChild(a); a.click(); setTimeout(() => { URL.revokeObjectURL(a.href); a.remove(); }, 500);
    }

    // Recepciones de mercadería (ID REC-AAAA-NNNNN; antes REC-<orden>-NN) para seguimiento en Auditoría
    let recs = null, ocsRaw = [], recQ = '', recCargando = false;
    async function cargarRec() {
        const f = fs(); if (!f || recCargando) return; recCargando = true; pintarRec();
        try { const sn = await f.getDocs(f.collection(db(), 'Seguimiento_OC')); recs = []; ocsRaw = []; sn.forEach(d => { const o = d.data(); ocsRaw.push({ id: d.id, ...o }); (o.recepciones || []).forEach(x => recs.push({ ...x, numeroOC: o.numeroOC, proveedor: o.proveedor, tipoConforme: x.conforme && typeof x.conforme.parcial === 'boolean' ? (x.conforme.parcial ? 'Parcial' : 'Total') : '' })); }); recs.sort((a, b) => String(b.fecha + (b.hora || '')).localeCompare(String(a.fecha + (a.hora || '')))); }
        catch (e) { recs = []; toast('Recepciones', 'No se pudieron leer: ' + e.message, 'error'); }
        recCargando = false; pintarRec();
    }
    function pintarRec() {
        const h = document.getElementById('rec-aud'); if (!h) return;
        if (recs == null && !recCargando) { cargarRec(); return; }
        const t = recQ.trim().toLowerCase(), vis = (recs || []).filter(x => !t || [x.recId, x.numeroOC, x.guia, x.proveedor].join(' ').toLowerCase().includes(t));
        h.innerHTML = `<h3 class="act-h">Recepciones de mercadería</h3>
        <p class="act-hint">Cada recepción de una orden de compra tiene un ID propio (<b>REC-AAAA-NNNNN</b>; las antiguas, REC-orden-NN) para seguirla.</p>
        <div class="sal-barra"><input id="rec-q" type="search" class="form-control" placeholder="REC-…, orden o guía" value="${esc(recQ)}" autocomplete="off" style="max-width:260px"></div>
        ${recCargando ? (window.SAR_Progreso ? window.SAR_Progreso.cargando('Cargando recepciones…') : 'Cargando recepciones…') : !vis.length ? '<p class="act-hint">Sin recepciones registradas.</p>' : `<div class="sal-tabla"><div class="sal-fila sal-cab"><span>ID</span><span>Orden</span><span>Fecha</span><span>Guía</span><span>Unidades</span><span>Motivo</span><span>Registró</span></div>${vis.slice(0, 200).map(x => `<div class="sal-fila"><span class="sal-n">${esc(x.recId)}<small>${esc((x.detalle || []).map(d => d.descripcion + ' (' + d.cantidad + ')').join(' · ').slice(0, 160))}</small></span><span>${esc(x.numeroOC)}</span><span>${esc(x.fecha)} ${esc(x.hora || '')}</span><span>${esc(x.guia || '—')}</span><span>${num(x.unidades)}</span><span>${x.anulada ? '<i class="sal-e sal-e--SIN_RESPALDO">Recepción anulada</i>' : '<i class="sal-e sal-e--LISTO">' + esc(x.tipoConforme ? 'Recepción conforme · ' + x.tipoConforme : 'Recepción de orden de compra') + '</i>'}${x.bodega ? '<small>Ingresó a ' + esc(x.bodega) + '</small>' : ''}</span><span>${esc(x.usuario || '')}</span></div>`).join('')}</div>`}`;
        const q = h.querySelector('#rec-q'); if (q) q.addEventListener('input', () => { recQ = q.value; const pos = q.selectionStart; pintarRec(); const n = document.getElementById('rec-q'); if (n) { n.focus(); n.setSelectionRange(pos, pos); } });
    }

    const root = () => document.getElementById('sal-root');
    function pintarSeg() {
        const h = document.getElementById('seg-root'); if (!h) return;
        h.innerHTML = `
        <h3 class="act-h">Seguimiento de un acta</h3>
        <p class="act-hint">Escribe el ID del acta (ej. <b>AE-2026-0001</b> o <b>RCO-2026-00001</b> de oxígeno) para ver todo su movimiento.</p>
        <div class="sal-barra"><input id="seg-q" type="search" placeholder="AE-2026-0001 o RCO-2026-00001" value="${esc(segId)}" autocomplete="off" style="max-width:260px"><button type="button" class="btn btn-primary" id="seg-b">Buscar</button>${seg && seg.acta ? '<button type="button" class="btn btn-outline" id="seg-csv">Descargar seguimiento (Excel)</button>' : ''}</div>
        ${segHtml()}`;
        const sq = h.querySelector('#seg-q'); const go = () => { segId = sq.value.trim().toUpperCase(); seguir(); };
        h.querySelector('#seg-b').addEventListener('click', go); sq.addEventListener('keydown', (e) => { if (e.key === 'Enter') go(); });
        const sc = h.querySelector('#seg-csv'); if (sc) sc.addEventListener('click', descargarSeg);
    }
    // ---------- Contable: libro (kárdex) de un producto ----------
    const fCL = (v) => { if (!v) return '—'; const d = new Date(v); return isNaN(d) ? '—' : d.toLocaleDateString('es-CL', { timeZone: 'America/Santiago' }) + (String(v).length > 10 ? ' ' + d.toLocaleTimeString('es-CL', { hour: '2-digit', minute: '2-digit', timeZone: 'America/Santiago' }) : ''); };
    async function abrirLibro(sel) {
        const V = window.SAR_VidaProducto; if (!V) return;
        contCargando = true; cont = null; libBodega = ''; libLote = ''; libTipo = ''; pintar();
        try {
            const { p, datos } = await V.reunir(sel);
            const mios = filas.filter(x => (sel.ids && sel.ids.includes(x.id)) || p.nombres.has(V.norm(x.nombre)) || (x.codigo && p.codigos.has(String(x.codigo))) || (sel.codigoSAR && sel.codigoSAR !== '#N/A' && x.codigoSAR === sel.codigoSAR));
            datos.insumos = datos.insumos && datos.insumos.length ? datos.insumos : [];
            const r = V.construir(datos, p), lib = V.libro(r.eventos);
            const stock = mios.reduce((t, x) => t + x.q, 0), sg = mios.reduce((t, x) => t + x.sg, 0), porMov = lib.length ? lib[lib.length - 1].saldo : 0;
            cont = { sel, lib, libHistorial: datos.historial || [], kdx: null, mios, stock, sg, porMov, reservado: r.resumen.reservado };
        } catch (e) { toast('Contable', 'No se pudo armar el libro: ' + (e.message || e), 'error'); }
        contCargando = false; pintar();
    }
    function kardexContActual() {
        if (!cont || !window.SAR_Kardex) return null;
        return window.SAR_Kardex.construirKardex(cont.libHistorial || [], { bodega: libBodega, lote: libLote, tipo: libTipo, orden: 'asc' });
    }
    function csvLibro() {
        if (!cont) return; const celda = (v) => { let t = String(v == null ? '' : v); if (typeof v !== 'number' && /^[=+\-@\t\r]/.test(t)) t = "'" + t; return /[;"\n]/.test(t) ? '"' + t.replace(/"/g, '""') + '"' : t; };   /* v21.281: neutraliza fórmulas */
        const kdx = kardexContActual();
        let l;
        if (kdx) {
            l = [[`Kardex Contable · ${cont.sel.nombre}`, cont.sel.codigo ? 'ID ' + cont.sel.codigo : '', libBodega ? 'Bodega: ' + libBodega : 'Todas las bodegas', libLote ? 'Lote: ' + libLote : 'Todos los lotes'], [], ['Fecha y hora', 'Tipo', 'Bodega Origen', 'Ubicacion Origen', 'Bodega Destino', 'Ubicacion Destino', 'Lote', 'Vencimiento', 'Efecto Contable', 'Efecto Disponible', 'Saldo Contable', 'Saldo Disponible', 'Bultos (LPN)', 'Referencia / OC', 'Responsable', 'Motivo'], ...kdx.filas.map(f => [`${f.fechaFmt} ${f.horaFmt}`, f.tipoEtiqueta, f.bodegaOrigen, f.ubicacionOrigen || '', f.bodegaDestino, f.ubicacionDestino || '', f.loteTexto, f.vencimientoTexto || '', f.deltaContable, f.deltaDisponible, f.saldoContable, f.saldoDisponible, f.bultos.join(', '), f.referencia || '', f.usuario || '', f.motivo || '']), [], ['Stock actual (sistema)', cont.stock], ['Saldo Contable final (movimientos)', kdx.resumen.saldoContableFinal], ['Saldo Disponible final (movimientos)', kdx.resumen.saldoDisponibleFinal], ['Sobregiro actual', cont.sg]];
        } else {
            const V = window.SAR_VidaProducto, tipo = (e) => (e.tipoTxt || (V.TIPOS[e.tipo] ? V.TIPOS[e.tipo][0] : e.titulo));
            l = [[`Informe contable · ${cont.sel.nombre}`, cont.sel.codigo ? 'ID ' + cont.sel.codigo : ''], [], ['Fecha', 'Evento', 'Detalle', 'Motivo', 'Bodega', 'Lote', 'Entra', 'Sale', 'Saldo', 'Código', 'Responsable'], ...cont.lib.map(e => [fCL(e.f), tipo(e), e.detalle, e.motivo || '', e.bodega || '', e.lote || '', e.entra || '', e.sale || '', e.mueve ? e.saldo : '', e.codigo || '', e.user || '']), [], ['Stock actual', cont.stock], ['Saldo según movimientos', cont.porMov], ['Sobregiro', cont.sg]];
        }
        const a = document.createElement('a'); a.href = URL.createObjectURL(new Blob(['﻿' + l.map(x => x.map(celda).join(';')).join('\r\n')], { type: 'text/csv;charset=utf-8' }));
        a.download = `Contable_${(cont.sel.nombre || 'producto').replace(/[^a-z0-9]+/gi, '_').slice(0, 40)}_${new Date().toISOString().slice(0, 10)}.csv`; document.body.appendChild(a); a.click(); setTimeout(() => { URL.revokeObjectURL(a.href); a.remove(); }, 500);
    }
    /** v21.239: ventana con todo lo que se sabe de un movimiento del libro (cuándo, quién, lote, código, documento, motivo…). */
    const ETQ = { type: 'Tipo', tipo: 'Tipo', date: 'Fecha', fecha: 'Fecha', fechaDocumento: 'Fecha del documento', insumoName: 'Producto', producto: 'Producto', item: 'Producto', quantity: 'Cantidad', cantidad: 'Cantidad', delta: 'Efecto en el stock', deltaOrigen: 'Efecto origen', deltaDestino: 'Efecto destino', batch: 'Lote', lote: 'Lote', vence: 'Vence', expirationDate: 'Vence', lotes: 'Lotes', origin: 'Desde', dest: 'Hacia', bodega: 'Bodega', bodegaOrigen: 'Bodega origen', bodegaDestino: 'Bodega destino', ubicacionOrigen: 'Ubicación origen', ubicacionDestino: 'Ubicación destino', bultos: 'Bultos (LPN)', centro: 'Centro', document: 'Documento', codigoSeguimiento: 'Código', codigoIngreso: 'Código de ingreso', actaId: 'Acta', numero: 'N°', recepcion: 'Recepción', orden: 'Orden de compra', oc: 'Orden de compra', proveedor: 'Proveedor', documentos: 'Documentos', user: 'Responsable', usuario: 'Responsable', recibidoPor: 'Recibido por', emitidaPor: 'Emitida por', motivo: 'Motivo', observacion: 'Observación', estado: 'Estado', confirmacion: 'Confirmación', solicitado: 'Pedido', reservado: 'Reservado', reservaPrevia: 'Ya reservado', sinRespaldo: 'Sin respaldo (deuda)', saldoAntes: 'Saldo antes', saldoDespues: 'Saldo después', cajas: 'Cajas', ingresoAStock: 'Ingresó a stock', loteAntes: 'Lote antes', loteDespues: 'Lote después', venceAntes: 'Vence antes', venceDespues: 'Vence después', etiquetas: 'Etiquetas', unidadesLoteAntes: 'Unidades del lote antes', parcial: 'Parte del lote' };
    const valTxt = (k, v) => { if (v == null || v === '') return ''; if (typeof v === 'object' && typeof v.toDate === 'function') return v.toDate().toLocaleString('es-CL'); if (typeof v === 'object' && v.seconds != null) return new Date(v.seconds * 1000).toLocaleString('es-CL'); if (Array.isArray(v)) return v.map(x => x && typeof x === 'object' ? [x.batch || x.lote, x.used != null ? x.used + ' u.' : x.quantity != null ? x.quantity + ' u.' : '', x.expirationDate ? 'vence ' + x.expirationDate : ''].filter(Boolean).join(' · ') : String(x)).join(' | '); if (typeof v === 'object') return JSON.stringify(v).slice(0, 300); if (typeof v === 'boolean') return v ? 'Sí' : 'No'; if (k === 'delta' || k === 'deltaOrigen' || k === 'deltaDestino') return (Number(v) > 0 ? '+' : '') + v + ' u.'; return String(v); };
    function detalleMov(e) {
        if (!e) return; const raw = e.raw || {}, V = window.SAR_VidaProducto;
        const esKdx = e.fechaFmt !== undefined;
        const tit = esKdx ? (e.tipoEtiqueta || 'Movimiento') : ((e.tipoTxt || (V && V.TIPOS[e.tipo] ? V.TIPOS[e.tipo][0] : e.titulo) || 'Movimiento'));
        const subTxt = esKdx
            ? `${e.fechaFmt} ${e.horaFmt} · ${e.bodegaOrigen} -> ${e.bodegaDestino}${e.loteTexto ? ' · lote ' + e.loteTexto : ''}`
            : `${fCL(e.f)}${e.bodega ? ' · ' + e.bodega : ''}${e.lote ? ' · lote ' + e.lote : ''}`;
        const efNum = esKdx ? Number(e.deltaContable) : (e.entra ? Number(e.entra) : e.sale ? -Number(e.sale) : 0);
        const efStr = (efNum > 0 ? '+' : '') + efNum;
        const salNum = esKdx ? Number(e.saldoContable) : Number(e.saldo || 0);
        const codStr = esKdx ? (e.referencia || '') : (e.codigo || '');
        const prim = Object.keys(ETQ).filter(k => raw[k] != null && raw[k] !== '' && valTxt(k, raw[k]) !== '');
        const vistos = new Set(prim.map(k => ETQ[k])), filasDet = []; prim.forEach(k => { const l = ETQ[k]; if (filasDet.some(f => f[0] === l)) return; filasDet.push([l, (k === 'type' && V && V.TIPOS[raw[k]]) ? V.TIPOS[raw[k]][0] : valTxt(k, raw[k])]); });
        const resto = Object.keys(raw).filter(k => !ETQ[k] && !/^(raw|historial|b64|imagen)$/i.test(k) && valTxt(k, raw[k]) !== '');
        const html = `<p class="act-hint">${esc(subTxt)}</p>
          <div class="aud-det-res"><div><b>${esc(efStr)}</b><span>efecto contable</span></div>${esKdx ? `<div><b>${esc((e.deltaDisponible > 0 ? '+' : '') + e.deltaDisponible)}</b><span>efecto disponible</span></div>` : ''}<div><b>${num(salNum)}</b><span>saldo contable</span></div>${codStr ? `<div><b>${esc(codStr)}</b><span>referencia</span></div>` : ''}</div>
          ${esKdx && e.bultos && e.bultos.length ? `<p class="act-hint"><b>Bultos (LPN):</b> ${esc(e.bultos.join(', '))}</p>` : ''}
          ${filasDet.length ? `<dl class="aud-det">${filasDet.map(([l, v]) => `<dt>${esc(l)}</dt><dd>${esc(v)}</dd>`).join('')}</dl>` : `<p>${esc(e.detalle || '')}</p>`}
          ${e.motivo && !raw.motivo ? `<p><b>Motivo:</b> ${esc(e.motivo)}</p>` : ''}
          ${resto.length ? `<details class="aud-det-mas"><summary>Todos los datos registrados (${num(resto.length)})</summary><dl class="aud-det">${resto.map(k => `<dt>${esc(k)}</dt><dd>${esc(valTxt(k, raw[k]))}</dd>`).join('')}</dl></details>` : ''}`;
        if (window.SAR_Progreso && window.SAR_Progreso.confirmar) window.SAR_Progreso.confirmar({ titulo: tit, bloque: html, si: 'Cerrar', soloSi: true })   /* bloque: un <div>, no un <p>, porque trae <dl> y <details> */; void vistos;
    }
    function libroHtml() {
        if (contCargando) return window.SAR_Progreso ? window.SAR_Progreso.cargando('Armando el libro del producto…') : '<p class="act-hint">Armando el libro…</p>';
        if (!cont) return '<p class="act-hint">Busca un producto por nombre o ID para ver toda su historia: cuándo llegó, a qué bodega, cuándo se movió, cuándo salió, ajustes y ediciones.</p>';
        const kdx = kardexContActual();
        cont.kdx = kdx;
        const dif = cont.stock - cont.porMov, k = (n, t, c) => `<div class="sal-k" style="--c:${c}"><b>${num(n)}</b><span>${esc(t)}</span></div>`;
        const bdsOpts = kdx ? kdx.bodegasDisponibles.map(b => `<option value="${esc(b)}"${b === libBodega ? ' selected' : ''}>${esc(b)}</option>`).join('') : '';
        const lotOpts = kdx ? kdx.lotesDisponibles.map(l => `<option value="${esc(l)}"${l === libLote ? ' selected' : ''}>${esc(l)}</option>`).join('') : '';
        const tiposOpts = [['INGRESO', 'Ingreso'], ['REGULARIZACION', 'Regularización'], ['TRASPASO', 'Traspaso'], ['DESPACHO', 'Entrega / Despacho'], ['AJUSTE', 'Ajuste'], ['MERMA', 'Merma'], ['REUBICACION', 'Reubicación / Info']].map(([v, t]) => `<option value="${esc(v)}"${v === libTipo ? ' selected' : ''}>${esc(t)}</option>`).join('');
        const filtrosHtml = kdx ? `<div class="kdx-filtros">
          <select id="aud-lib-bod" class="form-control" aria-label="Filtrar Kardex contable por bodega"><option value="">Todas las bodegas (traspasos neto 0)</option>${bdsOpts}</select>
          <select id="aud-lib-lote" class="form-control" aria-label="Filtrar Kardex contable por lote"><option value="">Todos los lotes</option>${lotOpts}</select>
          <select id="aud-lib-tipo" class="form-control" aria-label="Filtrar Kardex contable por tipo"><option value="">Todos los tipos</option>${tiposOpts}</select>
          <span class="kdx-summary">${libBodega ? 'Bodega: ' + esc(libBodega) : 'Vista global (traspasos neto 0)'}${libLote ? ' · Lote: ' + esc(libLote) : ''} · ${num(kdx.filas.length)} movs</span>
        </div>` : '';
        let tablaHtml = '';
        if (kdx) {
            const filasKdx = kdx.filas.length ? kdx.filas.map((f, i) => {
                const efC = f.esTraspasoGlobalNetoCero ? `0 (${num(f.cantidadMostrada)} mov.)` : ((f.deltaContable > 0 ? '+' : '') + num(f.deltaContable));
                const efD = f.esTraspasoGlobalNetoCero ? '0' : ((f.deltaDisponible > 0 ? '+' : '') + num(f.deltaDisponible));
                const ubTxt = (f.ubicacionOrigen || f.ubicacionDestino) ? `${f.ubicacionOrigen || '—'} -> ${f.ubicacionDestino || '—'}` : '';
                const bultosTxt = f.bultos.length ? f.bultos.join(', ') : '';
                return `<tr class="aud-click" data-ev="${num(i)}" tabindex="0" title="Ver todo el detalle">
                  <td>${esc(f.fechaFmt)}<small>${esc(f.horaFmt)}</small></td>
                  <td><b>${esc(f.tipoEtiqueta)}</b><small>${esc(f.motivo || '')}</small></td>
                  <td><b>${esc(f.bodegaOrigen)}</b> → <b>${esc(f.bodegaDestino)}</b>${ubTxt ? '<small>Ubic: ' + esc(ubTxt) + '</small>' : ''}</td>
                  <td>${esc(f.loteTexto || 'S/L')}${f.vencimientoTexto ? '<small>Vto: ' + esc(f.vencimientoTexto) + '</small>' : ''}</td>
                  <td class="n">${esc(efC)}</td>
                  <td class="n">${esc(efD)}</td>
                  <td class="n"><b>${num(f.saldoContable)}</b>${f.saldoDisponible !== f.saldoContable ? '<small>Disp: ' + num(f.saldoDisponible) + '</small>' : ''}</td>
                  <td>${bultosTxt ? '<small><b>' + esc(bultosTxt) + '</b></small>' : ''}${esc(f.referencia || '')}${f.usuario ? '<small>' + esc(f.usuario) + '</small>' : ''}</td>
                </tr>`;
            }).join('') : '<tr><td colspan="8" class="act-hint">Sin movimientos para los filtros seleccionados.</td></tr>';
            tablaHtml = `<div class="sal-tabla"><table class="aud-lib"><thead><tr><th>Fecha / Hora</th><th>Tipo</th><th>Origen → Destino</th><th>Lote / Vto.</th><th class="n">Contable</th><th class="n">Disponible</th><th class="n">Saldo</th><th>Bulto / Doc. / Resp.</th></tr></thead><tbody>${filasKdx}<!-- guardian-ok: filasKdx escapado con esc() y num() --></tbody></table></div>`;
        } else {
            const V = window.SAR_VidaProducto;
            const tipo = (e) => (e.tipoTxt || (V.TIPOS[e.tipo] ? V.TIPOS[e.tipo][0] : e.titulo));
            tablaHtml = `<div class="sal-tabla"><table class="aud-lib"><thead><tr><th>Fecha</th><th>Evento</th><th>Bodega · lote</th><th class="n">Entra</th><th class="n">Sale</th><th class="n">Saldo</th><th>Código · responsable</th></tr></thead><tbody>
            ${cont.lib.map((e, i) => `<tr class="aud-${esc(e.clase)} aud-click" data-ev="${i}" tabindex="0" title="Ver todo el detalle"><td>${esc(fCL(e.f))}</td><td><b>${esc(tipo(e))}</b><small>${esc(e.motivo ? e.motivo + ' · ' : '')}${esc(e.detalle || '')}</small></td><td>${esc(e.bodega || '—')}${e.lote ? '<small>' + esc(e.lote) + '</small>' : ''}</td><td class="n">${e.entra || ''}</td><td class="n">${e.sale || ''}</td><td class="n">${e.mueve ? '<b>' + e.saldo + '</b>' : ''}</td><td>${esc(e.codigo || '')}${e.user ? '<small>' + esc(e.user) + '</small>' : ''}</td></tr>`).join('')}</tbody></table></div>`;
        }
        const fichasSgCont = esAdmin() ? (cont.mios || []).filter(x => num(x.sg) > 0) : [];
        const btnsRectCont = fichasSgCont.length
            ? fichasSgCont.map(x => `<button type="button" class="btn btn-outline btn-sm aud-rect-sg" data-id="${esc(x.id)}">Rectificar sobregiro (${esc(x.bodega || 'Bodega')}: ${Number(x.sg)} u.)</button>`).join('')
            : '';
        const BR = window.SAR_BodegaRecepcion;
        const contRecBanners = BR ? [...new Set((cont.mios || []).map(x => x.bodega).filter(Boolean))].map(b => BR.bannerHtml(b, { contexto: 'Contable', compacto: true, conAccionConsolidar: false })).filter(Boolean).join('') : '';
        return `<div class="aud-cab"><h3>${esc(cont.sel.nombre)}</h3><small>${cont.sel.codigo ? 'ID ' + esc(cont.sel.codigo) + ' · ' : ''}${cont.mios.map(x => esc(x.bodega) + (BR ? BR.badgeHtml(x.bodega, { corto: true }) : '') + ': ' + num(x.q)).join(' · ')}</small><div style="display:flex;gap:8px;flex-wrap:wrap;">${btnsRectCont}<!-- guardian-ok: btnsRectCont escapado con esc() y Number() --><button type="button" class="btn btn-outline" id="aud-lib-csv"><i class="ph ph-download-simple"></i> Descargar libro (Excel)</button></div></div>
        ${contRecBanners}<!-- guardian-ok: contRecBanners escapado en SAR_BodegaRecepcion -->
        <div class="sal-res">${k(cont.stock, 'Stock actual (todas las bodegas)', 'var(--sar-blue)')}${k(kdx ? kdx.resumen.saldoContableFinal : cont.porMov, 'Saldo según movimientos', 'var(--sar-green)')}${k(cont.sg, 'Sobregiro', 'var(--sar-orange)')}${k(cont.reservado, 'Reservado por actas', 'var(--sar-yellow)')}</div>
        ${dif ? `<p class="aud-dif">El stock actual difiere en <b>${dif > 0 ? '+' : ''}${num(dif)}</b> u. de lo que suman los movimientos registrados (ingresos anteriores al sistema, tomas de inventario o cargas sin movimiento). Cualquier cambio desde hoy queda con su código.</p>` : '<p class="aud-ok">El stock actual coincide con la suma de los movimientos.</p>'}
        ${filtrosHtml /* guardian-ok: filtrosHtml escapado con esc() y num() */}${tablaHtml /* guardian-ok: tablaHtml escapado con esc() y num() */}`;
    }

    function pintar() {
        pintarSeg();
        const r = root(); if (!r) return;
        const t = (busq || '').trim().toLowerCase();
        const vis = filas.filter(x => (!bodega || x.bodega === bodega) && (!soloPend || x.sg > 0) && (!t || (x.nombre + ' ' + x.codigo + ' ' + x.codigoSAR + ' ' + x.bodega).toLowerCase().includes(t)));
        const bodegas = [...new Set(filas.map(x => x.bodega).filter(Boolean))].sort((a, b) => a.localeCompare(b, 'es'));
        const sum = (k) => vis.reduce((s, x) => s + x[k], 0);
        const listos = vis.filter(x => x.estado === 'LISTO');
        const EM = window.SAR_ExistenciasMaestro;
        const visPorId = new Map(vis.map(x => [x.id, x]));
        const grupos = EM
            ? EM.agrupar(vis.map(x => ({ id: x.id, data: x.raw })), { locFilter: 'all', catFilter: 'all', statFilter: 'all', searchText: '' })
                .sort((a, b) => (b.sobregiroTotal - a.sobregiroTotal) || a.name.localeCompare(b.name, 'es'))
            : null;
        const estadoGrupo = (g) => {
            const fsG = g.fichas.map(f => visPorId.get(f.id)).filter(Boolean);
            if (fsG.some(f => f.estado === 'LISTO')) return 'LISTO';
            if (fsG.some(f => f.estado === 'SIN_RESPALDO')) return 'SIN_RESPALDO';
            if (g.provisional) return 'PROVISIONAL';
            return 'OK';
        };
        const renderDesgloseSaldos = (g) => {
            if (!EM || !desgAbiertos.has(g.clave)) return '';
            const incluirCeros = desgCeros.has(g.clave);
            const desg = EM.construirDesglose(g, { incluirCeros, asignacionesMap: asigMap || window.__exmAsigMap || null, llegadasMap: window.__exmLlegadasMap || null });
            const filasD = desg.visibles.length ? desg.visibles.map(d => {
                const fr = visPorId.get(d.docId);
                const btnCuad = fr && fr.estado === 'LISTO'
                    ? `<button type="button" class="btn btn-outline btn-sm sal-q" data-id="${esc(d.docId)}">Cuadrar</button>`
                    : (fr && fr.provisional && !fr.codigo ? `<button type="button" class="btn btn-outline btn-sm sal-id" data-id="${esc(d.docId)}" data-n="${esc(fr.nombre)}">Asignar ID</button>` : '');
                const btnRect = esAdmin() && fr && fr.sg > 0
                    ? `<button type="button" class="btn btn-outline btn-sm sal-rect" data-id="${esc(d.docId)}">Rectificar sobregiro</button>`
                    : '';
                const acc = `${btnCuad}${btnRect}`;
                const resHtml = d.reservado > 0
                    ? `<br><button type="button" class="btn-ver-reservas exm-res-link" data-doc-id="${esc(d.docId)}" data-bodega="${esc(d.bodega)}" title="Ver reservas activas en ${esc(d.bodega)}">Res. ${num(d.reservado)}</button>`
                    : '';
                const lockHtml = d.bloqueoTotal ? '<br><span class="res-lock-tag">Bloqueado por reserva</span>' : '';
                const recBadgeD = window.SAR_BodegaRecepcion ? window.SAR_BodegaRecepcion.badgeHtml(d.bodega, { corto: true }) : '';
                return `<tr class="${d.enCero ? 'exm-row-zero' : ''}"><td><b>${esc(d.bodega)}</b>${recBadgeD ? '<br>' + recBadgeD : ''}</td><td>${esc(d.ubicacion)}</td><td>${esc(d.lote)}</td><td>${esc(d.vencimiento || '—')}</td><td>${esc(d.fechaIngreso || '—')}</td><td class="n">${num(d.contable)}</td><td class="n"><b>${num(d.disponible)}</b>${resHtml}<!-- guardian-ok: resHtml escapado con esc() y num() -->${lockHtml}<!-- guardian-ok: lockHtml estático --></td><td class="n">${num(d.sobregiro)}</td><td>${acc}<!-- guardian-ok: acc escapado con esc() --></td></tr>`;   /* guardian-ok: recBadgeD escapado en SAR_BodegaRecepcion */
            }).join('') : '<tr><td colspan="9" class="act-hint">Sin lotes activos. Activa el interruptor para ver saldos en 0.</td></tr>';
            const tog = desg.totalCeros > 0 ? `<label class="exm-zero-toggle"><input type="checkbox" class="sal-chk-ceros" data-key="${esc(g.clave)}"${incluirCeros ? ' checked' : ''}> Mostrar lotes/bodegas en 0 (${num(desg.totalCeros)})</label>` : '';
            return `<div class="sal-desg-wrap"><div class="exm-desglose-head"><span class="act-hint" style="margin:0;">Desglose por bodega y lote de <b>${esc(g.name)}</b></span>${tog}<!-- guardian-ok: tog escapado con esc() y num() --></div><table class="sal-desg-tabla"><thead><tr><th>Bodega</th><th>Ubicación</th><th>Lote</th><th>Vence</th><th>Ingreso</th><th class="n">Contable</th><th class="n">Disponible</th><th class="n">Sobregiro</th><th></th></tr></thead><tbody>${filasD}<!-- guardian-ok: filasD escapado con esc() y num() --></tbody></table></div>`;
        };
        const tabs = `<div class="aud-tabs" role="tablist"><button type="button" role="tab" class="aud-tab${tab === 'disp' ? ' on' : ''}" data-tab="disp" aria-selected="${tab === 'disp'}"><i class="ph ph-package"></i> Disponible</button><button type="button" role="tab" class="aud-tab${tab === 'cont' ? ' on' : ''}" data-tab="cont" aria-selected="${tab === 'cont'}"><i class="ph ph-books"></i> Contable</button></div>`;
        const filasTablaHtml = grupos
            ? grupos.slice(0, 400).map(g => {
                const estG = estadoGrupo(g);
                const actasG = [...new Set(g.fichas.flatMap(f => (visPorId.get(f.id) || {}).actas || []).map(a => `${a.acta} (${a.qty})`))].join(', ');
                const nBod = g.bodegasActivas.length || g.bodegasTotales.length;
                const BR = window.SAR_BodegaRecepcion;
                const recBadgesSal = BR ? (g.bodegasActivas || []).map(b => BR.badgeHtml(b, { corto: true })).filter(Boolean).join(' ') : '';
                const pres = nBod === 1 ? esc(g.bodegasActivas[0] || g.bodegasTotales[0] || '') + (recBadgesSal ? '<br>' + recBadgesSal : '') : `${num(nBod)} bodegas · ${num(g.lotesActivos)} lote${g.lotesActivos === 1 ? '' : 's'}${recBadgesSal ? '<br>' + recBadgesSal : ''}`;
                const f0 = g.fichas.length === 1 ? visPorId.get(g.fichas[0].id) : null;
                const acc = `${f0 && f0.estado === 'LISTO' ? `<button type="button" class="btn btn-outline btn-sm sal-q" data-id="${esc(f0.id)}">Cuadrar</button>` : ''}${f0 && f0.provisional && !f0.codigo ? `<button type="button" class="btn btn-outline btn-sm sal-id" data-id="${esc(f0.id)}" data-n="${esc(f0.nombre)}">Asignar ID</button>` : ''}<button type="button" class="btn btn-outline btn-sm sal-kdx" data-key="${esc(g.clave)}">Kardex</button><button type="button" class="btn btn-outline btn-sm sal-desg-btn" data-key="${esc(g.clave)}">${desgAbiertos.has(g.clave) ? 'Ocultar' : 'Desglose'}</button>`;
                const subFis = g.mostrarFisico
                    ? (g.reservadoTotal > 0
                        ? `<button type="button" class="btn-ver-reservas stk-reserva" data-master-key="${esc(g.clave)}" title="Ver detalle de reservas activas y abrir flujo origen">Físico ${num(g.fisicoTotal)} (${num(g.reservadoTotal)} res.)</button>${g.bloqueoTotal ? '<span class="res-lock-tag">Bloqueado por reserva</span>' : ''}`
                        : `<small>Físico ${num(g.fisicoTotal)}</small>`)
                    : '';
                return `<div class="sal-fila"><span class="sal-n"><button type="button" class="sal-ver" data-n="${esc(g.name)}" data-c="${esc(g.codigoMP || '')}" data-sar="${esc(g.codigoSAR || '')}" data-ids="${esc((g.docIds || []).join(','))}">${esc(g.name)}</button><small>${esc(g.codigoSAR && g.codigoSAR !== '#N/A' ? g.codigoSAR + ' · ' : '')}${g.codigoMP ? 'ID ' + esc(g.codigoMP) + ' · ' : (g.provisional ? 'sin ID · ' : '')}${actasG ? esc(actasG) : ''}</small></span><span><b>${num(g.disponibleTotal)}</b>${subFis}<!-- guardian-ok: subFis escapado con esc() y num() --></span><span>${num(g.contableTotal)}</span><span class="${g.sobregiroTotal > 0 ? 'act-sin' : ''}">${num(g.sobregiroTotal)}</span><span>${pres}<!-- guardian-ok: pres escapado con esc() y num() --></span><span><i class="sal-e sal-e--${esc(estG)}">${esc(ETIQ[estG])}</i></span><span class="sal-acciones">${acc}<!-- guardian-ok: acc escapado con esc() --></span></div>${renderDesgloseSaldos(g)}`;
            }).join('')
            : vis.slice(0, 400).map(x => `<div class="sal-fila"><span class="sal-n"><button type="button" class="sal-ver" data-n="${esc(x.nombre)}" data-c="${esc(x.codigo || '')}">${esc(x.nombre)}</button><small>${x.codigo ? 'ID ' + esc(x.codigo) + ' · ' : (x.provisional ? 'sin ID · ' : '')}${x.actas.length ? esc(actasTxt(x)) : ''}</small></span><span><b>${num(x.disp)}</b></span><span>${num(x.contable)}</span><span class="${x.sg > 0 ? 'act-sin' : ''}">${num(x.sg)}</span><span>${esc(x.bodega)}</span><span><i class="sal-e sal-e--${esc(x.estado)}">${esc(ETIQ[x.estado])}</i></span><span>${x.estado === 'LISTO' ? `<button type="button" class="btn btn-outline sal-q" data-id="${esc(x.id)}">Cuadrar</button>` : ''}${x.provisional && !x.codigo ? `<button type="button" class="btn btn-outline sal-id" data-id="${esc(x.id)}" data-n="${esc(x.nombre)}">Asignar ID</button>` : ''}</span></div>`).join('');
        const totalDispVis = grupos ? grupos.reduce((s, g) => s + g.disponibleTotal, 0) : vis.reduce((s, x) => s + x.disp, 0);
        const totalValDisp = grupos ? grupos.reduce((s, g) => s + g.valorDisponible, 0) : vis.reduce((s, x) => s + x.valDisp, 0);
        const totalProdVis = grupos ? grupos.length : vis.length;
        const totalConSg = grupos ? grupos.filter(g => g.sobregiroTotal > 0).length : vis.filter(x => x.sg > 0).length;
        const disp = `
        <p class="act-hint"><b>Disponible</b> = cuántas unidades hay para entregar: lo que está en sistema menos lo ya entregado sin respaldo (sobregiro), sumando el disponible de cada bodega. Al ingresar la OC/SDC se <b>cuadra</b> y queda lo disponible.</p>
        <div class="sal-barra">
          <input type="search" id="sal-q" class="form-control" placeholder="Buscar insumo, ID, SAR o bodega…" value="${esc(busq)}" autocomplete="off" aria-label="Buscar insumo">
          <select id="sal-b" class="form-control" aria-label="Bodega"><option value="">Todas las bodegas</option>${bodegas.map(b => `<option${b === bodega ? ' selected' : ''}>${esc(b)}</option>`).join('')}</select>
          <label class="act-chk"><input type="checkbox" id="sal-sp"${soloPend ? ' checked' : ''}> Solo con sobregiro</label>
          <button type="button" class="btn btn-outline" id="sal-act"><i class="ph ph-arrows-clockwise"></i> Actualizar</button>
          <button type="button" class="btn btn-outline" id="sal-cx"><i class="ph ph-microsoft-excel-logo"></i> Excel contable y disponible</button>
          <button type="button" class="btn btn-outline btn-sm" id="sal-cd" title="Informe disponible en CSV">CSV disponible</button>
          <button type="button" class="btn btn-outline btn-sm" id="sal-cc" title="Informe contable en CSV">CSV contable</button>
          ${listos.length ? `<button type="button" class="btn btn-primary" id="sal-todo">Cuadrar ${listos.length} listo${listos.length > 1 ? 's' : ''}</button>` : ''}
        </div>
        <div id="sal-recep-banner" hidden></div>
        <div class="sal-res"><div><b>${totalDispVis.toLocaleString('es-CL')}</b><span>unidades disponibles</span></div><div><b>${totalProdVis}</b><span>productos</span></div><div><b>${totalConSg}</b><span>con sobregiro (${sum('sg')} u.)</span></div><div><b>${clp(totalValDisp)}</b><span>valor disponible</span></div></div>
        ${cargando ? (window.SAR_Progreso ? window.SAR_Progreso.cargando('Cargando el informe…') : 'Cargando el informe…') : !vis.length ? '<p class="act-hint">Sin insumos para mostrar.</p>' : `
        <p class="act-hint">Toca el nombre de un insumo para ver toda su historia (contable) o abre «Desglose» para ver el detalle por bodega y lote.</p>
        <div class="sal-tabla"><div class="sal-fila sal-cab"><span>Insumo</span><span>Disponible</span><span>Contable</span><span>Sobregiro</span><span>Presencia</span><span>Estado</span><span></span></div>
        ${filasTablaHtml}<!-- guardian-ok: filasTablaHtml escapado con esc() y num() --></div>${(grupos ? grupos.length : vis.length) > 400 ? '<p class="act-hint">Se muestran 400; el informe Excel incluye todos.</p>' : ''}`}`;
        const oxiD = '<div id="oxi-aud-d"></div><div id="sol-aud-d" class="sol-aud"></div>', oxiC = '<div id="oxi-aud-c"></div><div id="oxi-fact-aud"></div><div id="sol-aud-c" class="sol-aud"></div>';
        const conta = `
        <p class="act-hint"><b>Contable</b> es la historia completa de un producto, como un libro: cuándo llegó, a qué bodega, cuándo se movió o salió, ajustes, ediciones y recepciones, cada línea con su motivo y código.</p>
        <div class="sal-barra"><input type="search" id="aud-q" class="form-control" placeholder="Producto o ID de Mercado Público…" value="${esc(contQ)}" autocomplete="off" aria-label="Buscar producto"></div><div id="aud-sug" class="vp-sug"></div>
        <div id="aud-lib">${libroHtml()}</div>
        <div id="rec-aud"></div><div id="gob-aud"></div>${oxiC}`;
        r.innerHTML = `<div class="page-header mb-24"><div class="page-title"><h2>Auditoría</h2><p>Dos informes: lo que hay disponible y la historia contable de cada insumo.</p></div></div>${tabs}${tab === 'disp' ? disp + oxiD : conta}`;
        const salRecBan = r.querySelector('#sal-recep-banner');
        if (salRecBan && window.SAR_BodegaRecepcion) {
            window.SAR_BodegaRecepcion.pintarAvisoEn(salRecBan, bodega || '', { contexto: 'Auditoría Disponible', conAccionConsolidar: true, onDone: () => cargar() });
        }
        if (window.SAR_OxiCiclos) window.SAR_OxiCiclos[tab === 'disp' ? 'pintarDisponible' : 'pintarContable'](r.querySelector(tab === 'disp' ? '#oxi-aud-d' : '#oxi-aud-c'));
        if (tab === 'cont' && window.SAR_OxiFacturacion && window.SAR_OxiFacturacion.pintarContable) window.SAR_OxiFacturacion.pintarContable(r.querySelector('#oxi-fact-aud')).catch(() => {});
        if (window.SAR_Solicitudes && window.SAR_Solicitudes.pintarAuditoria) window.SAR_Solicitudes.pintarAuditoria(r.querySelector(tab === 'disp' ? '#sol-aud-d' : '#sol-aud-c'), tab === 'disp' ? 'disp' : 'cont').catch(() => {});
        r.querySelectorAll('.aud-tab').forEach(b => b.addEventListener('click', () => { tab = b.dataset.tab; pintar(); }));
        if (tab === 'cont') {
            pintarRec(); if (window.SAR_Gobernanza) window.SAR_Gobernanza.pintarLista(r.querySelector('#gob-aud'));
            const q = r.querySelector('#aud-q'), sug = r.querySelector('#aud-sug'); let tmr = null, lista = [];
            q.addEventListener('input', () => { contQ = q.value; clearTimeout(tmr); tmr = setTimeout(async () => { lista = window.SAR_VidaProducto ? await window.SAR_VidaProducto.sugerencias(q.value) : []; sug.innerHTML = lista.map((x, i) => `<button type="button" class="vp-op" data-i="${i}"><b>${esc(x.nombre)}</b>${x.codigo ? ' <small>ID ' + esc(x.codigo) + '</small>' : ''}</button>`).join(''); }, 250); });
            sug.addEventListener('click', (e) => { const b = e.target.closest('.vp-op'); if (!b) return; const x = lista[Number(b.dataset.i)]; if (x) { contQ = x.nombre; abrirLibro(x); } });
            const c = r.querySelector('#aud-lib-csv'); if (c) c.addEventListener('click', csvLibro);
            r.querySelectorAll('.aud-rect-sg').forEach(b => b.addEventListener('click', () => {
                const fr = (cont && cont.mios ? cont.mios.find(x => x.id === b.dataset.id) : null) || filas.find(x => x.id === b.dataset.id);
                abrirModalRectificarSobregiro({
                    docId: b.dataset.id,
                    docData: (fr && fr.raw) || null,
                    nombre: (fr && fr.nombre) || (cont && cont.sel && cont.sel.nombre) || 'Insumo',
                    bodega: (fr && fr.bodega) || '',
                    onDone: async () => { await cargar(); if (cont && cont.sel) await abrirLibro(cont.sel); }
                });
            }));
            const fb = r.querySelector('#aud-lib-bod'); if (fb) fb.addEventListener('change', (e) => { libBodega = e.target.value; pintar(); });
            const fl = r.querySelector('#aud-lib-lote'); if (fl) fl.addEventListener('change', (e) => { libLote = e.target.value; pintar(); });
            const ft = r.querySelector('#aud-lib-tipo'); if (ft) ft.addEventListener('change', (e) => { libTipo = e.target.value; pintar(); });
            /* v21.239 / Bloque 3: clic en una línea del libro → todo el detalle del movimiento */
            const lib = r.querySelector('#aud-lib'); if (lib && !lib.dataset.det) { lib.dataset.det = '1'; const abre = (e) => { const tr = e.target.closest('tr[data-ev]'); if (!tr || !cont) return; const idx = Number(tr.dataset.ev); const ev = cont.kdx ? cont.kdx.filas[idx] : cont.lib[idx]; detalleMov(ev); }; lib.addEventListener('click', abre); lib.addEventListener('keydown', (e) => { if (e.key === 'Enter') abre(e); }); }
            return;
        }
        r.querySelectorAll('.sal-kdx').forEach(b => b.addEventListener('click', () => {
            const g = grupos ? grupos.find(x => x.clave === b.dataset.key) : null;
            if (g && typeof window.openKardexModal === 'function') window.openKardexModal(g.id, g.name, g);
        }));
        r.querySelectorAll('.btn-ver-reservas').forEach(b => b.addEventListener('click', () => {
            if (!window.SAR_Reservas) return;
            const docId = b.dataset.docId;
            if (docId) {
                const fr = visPorId.get(docId);
                window.SAR_Reservas.abrirModalReservas({
                    docId,
                    docData: (fr && fr.raw) || null,
                    nombre: (fr && fr.nombre) || 'Insumo',
                    bodega: b.dataset.bodega || (fr && fr.bodega) || ''
                });
                return;
            }
            const g = grupos ? grupos.find(x => x.clave === b.dataset.masterKey) : null;
            if (g) window.SAR_Reservas.abrirModalReservas({ nombre: g.name, maestro: g });
        }));
        r.querySelectorAll('.sal-desg-btn').forEach(b => b.addEventListener('click', () => {
            const k = b.dataset.key; if (desgAbiertos.has(k)) desgAbiertos.delete(k); else desgAbiertos.add(k); pintar();
        }));
        r.querySelectorAll('.sal-chk-ceros').forEach(chk => chk.addEventListener('change', () => {
            const k = chk.dataset.key; if (chk.checked) desgCeros.add(k); else desgCeros.delete(k); pintar();
        }));
        r.querySelector('#sal-b').addEventListener('change', (e) => { bodega = e.target.value; pintar(); });
        r.querySelector('#sal-sp').addEventListener('change', (e) => { soloPend = e.target.checked; pintar(); });
        const sq = r.querySelector('#sal-q'); sq.addEventListener('input', () => { busq = sq.value; const pos = sq.selectionStart; pintar(); const n = document.getElementById('sal-q'); if (n) { n.focus(); n.setSelectionRange(pos, pos); } });
        r.querySelector('#sal-act').addEventListener('click', cargar);
        r.querySelectorAll('.sal-ver').forEach(b => b.addEventListener('click', () => { tab = 'cont'; contQ = b.dataset.n; abrirLibro({ nombre: b.dataset.n, codigo: b.dataset.c, codigoSAR: b.dataset.sar || '', ids: (b.dataset.ids || '').split(',').filter(Boolean) }); }));
        r.querySelector('#sal-cd').addEventListener('click', () => descargar('disponible', 'csv'));
        r.querySelector('#sal-cc').addEventListener('click', () => descargar('contable', 'csv'));
        r.querySelector('#sal-cx').addEventListener('click', () => descargar('', 'xlsx'));
        r.querySelectorAll('.sal-q').forEach(b => b.addEventListener('click', async () => {
            const ref = (prompt('N° de la OC/SDC con que ingresó este stock (opcional):') || '').trim();
            b.disabled = true;
            try { const c = await window.SAR_Progreso.correr('Cuadrando el insumo…', () => cuadrarUno(b.dataset.id, ref), (x) => `${x.cuadrado} u. descontadas; sobregiro restante: ${x.sobregiro}`, { informe: true }); await cargar(); }
            catch (e) { toast('No se cuadró', e.message, 'error'); b.disabled = false; }
        }));
        r.querySelectorAll('.sal-rect').forEach(b => b.addEventListener('click', () => {
            const fr = visPorId.get(b.dataset.id) || filas.find(x => x.id === b.dataset.id);
            abrirModalRectificarSobregiro({
                docId: b.dataset.id,
                docData: (fr && fr.raw) || null,
                nombre: (fr && fr.nombre) || 'Insumo',
                bodega: (fr && fr.bodega) || '',
                onDone: () => cargar()
            });
        }));
        r.querySelectorAll('.sal-id').forEach(b => b.addEventListener('click', async () => {
            const cod = (prompt(`ID del producto (Mercado Público) para "${b.dataset.n}":`) || '').replace(/\D/g, '');
            if (!cod) return;
            b.disabled = true;
            try {
                await window.SAR_Progreso.correr('Asignando el ID al producto…', async () => {
                    const f = fs();
                    await f.updateDoc(f.doc(f.collection(db(), 'Insumos'), b.dataset.id), { codigoMP: cod });
                    const id = (String(cod).normalize('NFD').replace(/[^a-z0-9]+/gi, '-').toLowerCase()).slice(0, 60);
                    await f.setDoc(f.doc(f.collection(db(), 'Catalogo_Productos'), id), { descripcion: b.dataset.n, descripcion_lower: String(b.dataset.n).toLowerCase(), codigoMP: cod, insumoName: b.dataset.n, sinOrden: true, origen: 'MANUAL', actualizado: f.serverTimestamp() }, { merge: true });
                }, `ID ${cod} asignado a ${b.dataset.n}`);
                await cargar();
            } catch (e) { toast('No se asignó el ID', e.message || String(e), 'error'); b.disabled = false; }
        }));
        const tt = r.querySelector('#sal-todo');
        if (tt) tt.addEventListener('click', async () => {
            const ref = (prompt(`Se cuadrarán ${listos.length} insumos. N° de la OC/SDC (opcional):`) || '').trim();
            tt.disabled = true; let ok = 0, mal = 0;
            for (const x of listos) { try { await cuadrarUno(x.id, ref); ok++; } catch (e) { mal++; } }
            toast(mal ? 'Cuadre parcial' : 'Cuadrado', `${ok} cuadrados${mal ? `, ${mal} con error` : ''}.`, mal ? 'warning' : 'success'); await cargar();
        });
    }
    function abrir() { cargar(); }
    window.SAR_Saldos = { detalleMov, abrir, seguir, pintarSeg, _id: (v) => { segId = v; }, fila, csv: (t) => csv(t), datosInforme, _set: (f) => { filas = f; }, cuadrarUno, rectificarSobregiro, abrirModalRectificarSobregiro, esAdmin };
    if (typeof module !== 'undefined' && module.exports) module.exports = window.SAR_Saldos;
})(typeof window !== 'undefined' ? window : globalThis, typeof document !== 'undefined' ? document : { body: null });
