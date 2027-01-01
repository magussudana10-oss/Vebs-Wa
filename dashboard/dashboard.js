// VEBS Dashboard Jatim 5 — client. Desain mengikuti preview bos; semua angka berasal dari /dashboard/data.
// Indikator tanpa sumber data (PQI, Revenue, Business Cost, Profit) ditampilkan "Belum terhubung", tidak dikarang.
(() => {
  "use strict";
  const $ = id => document.getElementById(id);
  const esc = s => String(s ?? "").replace(/[&<>"']/g, c => ({ "&": "&amp;", "<": "&lt;", ">": "&gt;", '"': "&quot;", "'": "&#39;" }[c]));
  const nf = (d = 0) => new Intl.NumberFormat("id-ID", { minimumFractionDigits: d, maximumFractionDigits: d });
  const int = n => nf(0).format(n || 0);
  const jt = n => nf(1).format((n || 0) / 1e6);
  const rpJt = n => `Rp ${jt(n)} jt`;
  const rpM = n => Math.abs(n) >= 1e9 ? `Rp ${nf(2).format(n / 1e9)} M` : rpJt(n);
  const rpFull = n => `Rp ${nf(0).format(n || 0)}`;
  const pct = (x, d = 1) => x === null || x === undefined || !Number.isFinite(x) ? "—" : `${nf(d).format(x * 100)}%`;
  const NA = `<span class="chip-na">Belum terhubung</span>`;
  const PAGES = {
    overview: ["Overview Jatim 5 Performance", "Ringkasan kinerja regional dalam satu tampilan."],
    area: ["Area Head Performance", "Analisis kinerja per Area."],
    point: ["Point Performance", "Analisis kinerja pada level Point dan BP."],
    pipeline: ["Pipeline dan Target vs Realisasi", "Perjalanan Approve UK hingga pencairan dan pencapaian target."],
    productivity: ["Productivity BP", "Produktivitas BP berdasarkan output pencairan."],
    data: ["Data Management", "Sumber data dan status validasinya."],
    users: ["User Management", "Pengaturan akun dan hak akses."],
    settings: ["System Settings", "Konfigurasi dasar dashboard."]
  };
  const S = { page: "overview", area: "", point: "", q: "", loading: true, error: "" };
  let D = null, timer = null;

  // ---------- util data ----------
  const st = (u, k) => (u.st && u.st[k]) || { n: 0, a: 0 };
  const keyArea = v => String(v ?? "").trim().replace(/\s+/g, " ").toLocaleLowerCase("id-ID");
  function portfolioHealthTable(lp) {
    const defs = [["Current", "current"], ["DPD 1–30", "dpd1_30"], ["DPD 31–60", "dpd31_60"], ["DPD 61–90", "dpd61_90"]];
    const rows = defs.map(([label, key]) => ({ label, ...(lp?.buckets?.[key] || {}) })).filter(x => Number.isFinite(x.rr));
    if (!rows.length) return naBody("Snapshot Current/DPD belum tersedia lengkap.");
    return `<div class="scroll"><table><thead><tr><th>Bucket</th><th>Total Loan</th><th>Paid</th><th>RR</th><th>Cutoff</th></tr></thead><tbody>${rows.map(b => `<tr><td>${b.label}</td><td>${int(b.total)}</td><td>${int(b.paid)}</td><td class="ov2-tag">${pct(b.rr, 2)}</td><td>${esc(b.cutoff || lp.cutoff || "-")}</td></tr>`).join("")}</tbody></table></div>`;
  }
  function areaDpdBars(areas, lp) {
    const rows = areas.map(a => ({ label: a.name, rr: lp?.buckets?.dpd1_30?.areas?.[keyArea(a.name)]?.rr ?? null })).filter(x => x.rr !== null).sort((a,b) => b.rr-a.rr);
    return rows.length ? `${hbars(rows.map(a => ({ label:a.label, v:a.rr, max:1, rr:a.rr })), r => pct(r.rr, 2))}<div class="note">RR DPD 1–30 per Area · cutoff ${esc(lp.buckets.dpd1_30.cutoff || "-")}.</div>` : naBody("Snapshot DPD 1–30 belum tersedia per Area.");
  }
  const failN = u => st(u, "fail").n;
  const allN = u => u.noa + failN(u); // Approve UK terdaftar pada periode = cair + menunggu + gagal
  const elapsed = () => D.meta.elapsedDays, days = () => D.meta.daysInMonth;
  const forecastOf = u => elapsed() > 0 ? u.amount / elapsed() * days() : null;
  const paceOf = u => u.target && elapsed() > 0 ? u.amount / (u.target * elapsed() / days()) : null;
  const badgeOf = u => {
    const p = paceOf(u);
    if (p === null) return ["–", ""];
    return p >= 1 ? ["On Track", ""] : p >= 0.9 ? ["Monitor", "warn"] : ["Need Focus", "low"];
  };
  const achCls = a => a === null ? "na" : a >= 1 ? "pos" : a >= 0.9 ? "mid" : "";
  const msg = s => { const t = $("toast"); t.textContent = s; t.style.display = "block"; setTimeout(() => { t.style.display = "none"; }, 2200); };
  const areaByName = n => D.areas.find(a => a.name === n);
  const currentUnits = () => S.point && S.area ? (areaByName(S.area)?.points || []).filter(p => p.name === S.point) : S.area ? (areaByName(S.area)?.points || []) : D.areas;
  const sumUnits = list => {
    const t = { name: "Total", target: null, noa: 0, amount: 0, st: {} };
    for (const u of list) {
      if (u.target !== null && u.target !== undefined) t.target = (t.target || 0) + u.target;
      t.noa += u.noa; t.amount += u.amount;
      for (const k of ["paid", "wait", "fail", "ntb", "etb", "unk"]) { const s = st(u, k), c = t.st[k] || { n: 0, a: 0 }; t.st[k] = { n: c.n + s.n, a: c.a + s.a }; }
    }
    t.ach = t.target ? t.amount / t.target : null; t.gap = t.target !== null ? t.target - t.amount : null;
    return t;
  };

  // ---------- komponen ----------
  const card = (label, value, small, cls = "") => `<div class="card"><label>${label}</label><b class="${cls}">${value}</b><small>${small || ""}</small></div>`;
  const panel = (title, body) => `<section class="panel"><div class="ph">${title}</div><div class="pb">${body}</div></section>`;
  const ovPanel = (title, body) => `<article class="ov2-panel"><div class="ov2-head">${title}</div><div class="ov2-body">${body}</div></article>`;
  const naBody = (text) => `<div class="empty">${NA}<div style="margin-top:8px">${text}</div></div>`;
  const legend = items => `<div class="legend">${items.map(i => `<span><i style="background:${i[1]}"></i>${i[0]}</span>`).join("")}</div>`;
  const periodSelect = () => `<select id="period" class="control" data-act="period">${D.meta.periods.map(p => `<option value="${p.key}"${p.key === D.meta.period ? " selected" : ""}>${esc(p.label)}</option>`).join("")}</select>`;
  const areaSelect = (id, all) => `<select id="${id}" class="control" data-act="${id}"><option value="">${all}</option>${D.areas.map(a => `<option${S.area === a.name ? " selected" : ""}>${esc(a.name)}</option>`).join("")}</select>`;
  const pointSelect = () => {
    const pts = S.area ? (areaByName(S.area)?.points || []) : [];
    return `<select id="pointSel" class="control" data-act="pointSel"><option value="">Semua Point${S.area ? " di Area" : ""}</option>${pts.map(p => `<option${S.point === p.name ? " selected" : ""}>${esc(p.name)}</option>`).join("")}</select>`;
  };

  // Grafik garis: series = [{color, values:[n|null], dash}], nilai dalam rupiah, sumbu Y dalam miliar.
  function lineChart(labels, series, w = 330, h = 150) {
    const pl = 34, pr = 10, pt = 10, pb = 22, iw = w - pl - pr, ih = h - pt - pb;
    const all = series.flatMap(s => s.values).filter(v => v !== null && Number.isFinite(v));
    const max = Math.max(...all, 1) * 1.08;
    const X = i => pl + (labels.length > 1 ? i * iw / (labels.length - 1) : iw / 2), Y = v => pt + ih - v / max * ih;
    let grid = "";
    for (let i = 0; i <= 3; i++) { const v = max * i / 3, y = Y(v); grid += `<path d="M${pl} ${y}H${w - pr}" stroke="#24464d" stroke-dasharray="3 4"/><text x="${pl - 4}" y="${y + 3}" text-anchor="end" fill="#8daeb2" font-size="8">${nf(1).format(v / 1e9)}</text>`; }
    const lines = series.map(s => {
      let d = "", pen = false;
      s.values.forEach((v, i) => { if (v === null || !Number.isFinite(v)) { pen = false; return; } d += `${pen ? "L" : "M"}${X(i).toFixed(1)} ${Y(v).toFixed(1)}`; pen = true; });
      const dots = s.dots ? s.values.map((v, i) => v === null ? "" : `<circle cx="${X(i).toFixed(1)}" cy="${Y(v).toFixed(1)}" r="3" fill="${s.color}"/>`).join("") : "";
      return `<path d="${d}" fill="none" stroke="${s.color}" stroke-width="${s.width || 3}"${s.dash ? ` stroke-dasharray="${s.dash}"` : ""}/>${dots}`;
    }).join("");
    const k = Math.max(1, Math.ceil(labels.length / 8)); const xl = labels.map((l, i) => i % k !== 0 && i !== labels.length - 1 ? "" : `<text x="${X(i)}" y="${h - 6}" text-anchor="middle" fill="#8daeb2" font-size="9">${esc(l)}</text>`).join("");
    return `<svg viewBox="0 0 ${w} ${h}">${grid}${lines}${xl}</svg><div class="note" style="margin-top:2px">Sumbu Y dalam miliar rupiah (M) · sumbu X = tanggal disbursement.</div>`;
  }
  // Grafik batang berkelompok (juta rupiah): pasangan [aktual, pembanding].
  function groupBars(rows, aName, bName, w = 520, h = 210) {
    const pl = 40, pb = 70, pt = 10, iw = w - pl - 30, ih = h - pt - pb;
    const max = Math.max(...rows.flatMap(r => [r.a || 0, r.b || 0]), 1) * 1.1, step = iw / Math.max(rows.length, 1), bw = Math.min(16, step / 3);
    let g = "";
    for (let i = 0; i <= 3; i++) { const v = max * i / 3, y = pt + ih - v / max * ih; g += `<path d="M${pl} ${y}H${w - 24}" stroke="#24464d" stroke-dasharray="3 4"/><text x="${pl - 4}" y="${y + 3}" text-anchor="end" fill="#8daeb2" font-size="8">${nf(0).format(v / 1e6)}</text>`; }
    const bars = rows.map((r, i) => {
      const x = pl + i * step + step / 2, ha = (r.a || 0) / max * ih, hb = (r.b || 0) / max * ih;
      return `<rect x="${x - bw - 1}" y="${pt + ih - ha}" width="${bw}" height="${ha}" fill="#55d8d2"/><rect x="${x + 1}" y="${pt + ih - hb}" width="${bw}" height="${hb}" fill="#e9b94f" opacity=".9"/><text transform="translate(${x + 3} ${pt + ih + 9}) rotate(45)" fill="#8daeb2" font-size="8">${esc(r.label.length > 16 ? r.label.slice(0, 15) + "…" : r.label)}</text>`;
    }).join("");
    return `<svg viewBox="0 0 ${w} ${h}">${g}${bars}</svg><div class="note" style="margin-top:2px">Sumbu Y dalam juta rupiah (jt). ${esc(aName)} = teal, ${esc(bName)} = kuning.</div>`;
  }
  const hbars = (rows, fmt) => rows.map(r => `<div class="hbar"><span>${esc(r.label)}</span><div class="t"><i style="width:${Math.max(0, Math.min(100, (r.v || 0) * 100 / (r.max || 1)))}%"></i></div><b>${fmt(r)}</b></div>`).join("");
  // Kumulatif harian: realisasi (per disbursement_date) vs target pro-rata linier (target bulan x hari / jumlah hari).
  const dailySeries = () => {
    const map = new Map(D.daily.map(d => [Number(d.date.slice(8)), d.amount]));
    const lastData = D.daily.length ? Number(D.daily[D.daily.length - 1].date.slice(8)) : 0;
    const last = Math.min(days(), Math.max(lastData, elapsed()));
    const labels = [], actual = [], pace = []; let cum = 0;
    for (let d = 1; d <= last; d++) { cum += map.get(d) || 0; labels.push(String(d)); actual.push(cum); pace.push(D.total.target !== null ? D.total.target * d / days() : null); }
    return { labels, actual, pace };
  };

  // ---------- halaman ----------
  function overview() {
    const T = D.total, m = D.meta, ws = dailySeries();
    const areasByAch = [...D.areas].filter(a => a.ach !== null).sort((a, b) => b.ach - a.ach);
    const lp = D.loanPaid, lpR = lp?.regional?.rr;
    const rad = (k, ico, t, sub, v) => `<div class="ov2-rad ov2-${k}"><span class="ov2-icon">${ico}</span><b>${t}</b>${v ? `<b class="v">${v}</b>` : ""}<small${v ? "" : ' class="na"'}>${sub}</small></div>`;
    const evalRow = (n, t, d) => `<div class="ov2-evalrow"><span class="ov2-num">${n}</span><div><b>${t}</b><small>${d}</small></div></div>`;
    const low = [...D.areas.flatMap(a => a.points.map(p => ({ ...p, area: a.name })))].filter(p => p.ach !== null).sort((a, b) => a.ach - b.ach).slice(0, 3);
    const e1 = T.target ? `Pencapaian ${rpJt(T.amount)} dari target ${rpJt(T.target)} (${pct(T.ach)}). Gap ${rpJt(T.gap)}. ${T.forecast !== null ? `Proyeksi linier akhir periode ${rpJt(T.forecast)} (${pct(T.forecastAch)}).` : ""}` : `Pencapaian ${rpJt(T.amount)} (${int(T.noa)} NOA). Target bulan ini belum terbaca dari Google Sheets.`;
    const e2 = lp ? `Loan Paid (RR Current) ${pct(lpR, 2)} per cutoff ${esc(lp.cutoff || "-")}. PQI mingguan belum terhubung.` : "PQI dan Loan Paid belum terhubung: snapshot Current/DPD belum tersedia atau histori PQI mingguan belum disimpan.";
    const best = areasByAch[0], worst = areasByAch[areasByAch.length - 1];
    const e3 = best && worst ? `Achievement tertinggi ${esc(best.name)} (${pct(best.ach)}), terendah ${esc(worst.name)} (${pct(worst.ach)}). Point terendah: ${low.map(p => `${esc(p.name)} ${pct(p.ach)}`).join(", ") || "-"}.` : "Target belum tersedia sehingga ranking Area belum bisa dibuat.";
    const areaRows = D.areas.map(a => `<tr><td>${esc(a.name)}</td><td>${a.target !== null ? jt(a.target) : "—"}</td><td>${jt(a.amount)}</td><td class="ov2-tag">${pct(a.ach)}</td></tr>`).join("");
    const lpRows = lp ? D.areas.map(a => ({ label: a.name, v: a.loanPaid?.rr ?? 0, max: 1, rr: a.loanPaid?.rr ?? null })) : [];
    return `<div class="ov2">
<header class="ov2-banner"><h2>JATIM 5 · PERFORMANCE OVERVIEW</h2><div class="ov2-sub">REGIONAL BUSINESS PERFORMANCE DASHBOARD</div></header>
<div class="ov2-filters"><span class="ov2-chip">PERIODE · ${periodSelect()}</span><span class="ov2-chip">REGIONAL · Jawa Timur 5</span><span class="ov2-chip">AREA · Semua Area (${D.areas.length})</span><span class="ov2-chip">DATA · Kp Daily ${esc(m.asOfDate || "-")}</span></div>
<main class="ov2-layout">
<section class="ov2-col ov2-left">
${ovPanel("Disbursement Growth Analysis", `${legend([["Actual Growth", "#55d8d2"], ["Target Growth (pro-rata)", "#e9b94f"]])}${lineChart(ws.labels, [{ color: "#55d8d2", values: ws.actual }, { color: "#e9b94f", values: ws.pace, width: 2 }])}`)}
${ovPanel("Monthly Area Performance", `<div class="scroll"><table><thead><tr><th>Area</th><th>Target (jt)</th><th>Actual (jt)</th><th>Achv.</th></tr></thead><tbody>${areaRows}<tr class="tot"><td>Total</td><td>${T.target !== null ? jt(T.target) : "—"}</td><td>${jt(T.amount)}</td><td class="ov2-tag">${pct(T.ach)}</td></tr></tbody></table></div>`)}
${ovPanel("Portfolio Health · RR per DPD Bucket", portfolioHealthTable(lp))}
</section>
<section class="ov2-col ov2-center">
<article class="ov2-panel ov2-core"><div class="ov2-head" style="text-align:center">Regional Performance Command Center</div><div class="ov2-stage"><div class="ov2-orbit"></div><div class="ov2-ring"><div><strong>JATIM 5</strong><small>REGIONAL</small></div></div>
${rad("r1", "▣", "Disbursement", T.target ? `Target ${rpM(T.target)} · ${pct(T.ach)}` : `${int(T.noa)} NOA`, rpM(T.amount))}
${rad("r2", "◉", "Forecast", T.forecast !== null ? `End period · ${pct(T.forecastAch)}` : "Data belum cukup", T.forecast !== null ? rpM(T.forecast) : "")}
${rad("r3", "▣", "Disbursement Growth", "Pace vs target pro-rata", T.paceAch !== null ? pct(T.paceAch) : "")}
${rad("r4", "◉", "Profitability", "Belum terhubung", "")}
${rad("r5", "▣", "Loan Paid", lp ? `RR Current · cutoff ${esc(lp.cutoff || "-")}` : "Snapshot Current belum ada", lp ? pct(lpR, 2) : "")}
${rad("r6", "◉", "Business Cost", "Belum terhubung", "")}
${rad("r7", "▣", "PQI Trend", "Belum terhubung", "")}
${rad("r8", "▣", "Portfolio Health", lp?.buckets?.dpd1_30 ? "RR DPD 1–30" : "Belum terhubung", lp?.buckets?.dpd1_30 ? pct(lp.buckets.dpd1_30.rr, 2) : "")}
</div></article>
<article class="ov2-panel ov2-eval"><div class="ov2-head">Monthly Evaluation &amp; Executive Insights</div><div class="ov2-body">${evalRow("01", "Disbursement Performance", e1)}${evalRow("02", "Portfolio Quality Review", e2)}${evalRow("03", "Focus &amp; Strategy", e3)}</div></article>
</section>
<section class="ov2-col ov2-right">
${ovPanel("Area Achievement Comparative Analysis", areasByAch.length ? `${hbars(areasByAch.map(a => ({ label: a.name, v: a.ach, max: Math.max(1, areasByAch[0].ach), ach: a.ach })), r => pct(r.ach))}<div class="note">Bar = achievement terhadap target bulan (${D.areas.length} Area).</div>` : naBody("Target bulan ini belum terbaca."))}
${ovPanel("Area Collection Health · RR DPD 1–30", areaDpdBars(D.areas, lp))}
${ovPanel("Loan Paid &amp; Portfolio Health", lp ? `${hbars(lpRows, r => pct(r.rr, 1))}<div class="note">Loan Paid = RR Current per Area, cutoff ${esc(lp.cutoff || "-")}.</div>` : naBody("Snapshot Current belum tersimpan. Kirim file Current ke VEBS."))}
</section></main>
<div class="ov2-bottom">${ovPanel("Regional KPI Snapshot", `<div class="legend"><span>NOA ${int(T.noa)}</span><span>Sudah Cair ${int(T.st.paid.n)} · ${rpJt(T.st.paid.a)}</span><span>Menunggu ${int(T.st.wait.n)} · ${rpJt(T.st.wait.a)}</span><span>Gagal ${int(T.st.fail.n)} · ${rpJt(T.st.fail.a)} (tidak dihitung)</span><span>NTB ${int(T.st.ntb.n)} · ${rpJt(T.st.ntb.a)}</span><span>ETB ${int(T.st.etb.n)} · ${rpJt(T.st.etb.a)}</span></div>`)}${ovPanel("Dashboard Data Status", `<div style="color:#9ebdc0;font-size:10px;line-height:1.6">Kp Daily: ${esc(m.source.fileName || "-")} · diterima ${esc(fmtTs(m.source.savedAt))}<br>Target: ${m.hasTarget ? "terbaca dari Google Sheets" : `belum terbaca${m.targetError ? " — " + esc(m.targetError) : ""}`}<br>Proyeksi dan target pro-rata dihitung sampai tanggal ${esc(m.asOfDate || "-")} (${m.elapsedDays}/${m.daysInMonth} hari).</div>`)}</div>
<div class="foot">DATA NYATA · Kp Daily Jatim 5 (Sudah Cair + Menunggu Pencairan; Gagal Dicairkan tidak dihitung) · NOA = loan_id unik · PQI, Revenue, Business Cost, Profit belum terhubung</div></div>`;
  }

  function areaPage() {
    const list = currentUnits(), T = sumUnits(list), sel = !!S.area;
    const title = sel ? `Area Head ${S.area}` : "Seluruh Area Head · Jatim 5";
    const F = T.amount && elapsed() > 0 ? T.amount / elapsed() * days() : null;
    const lp = D.loanPaid, lpRR = sel ? areaByName(S.area)?.loanPaid?.rr : lp?.regional?.rr;
    const rows = list.map(u => `<tr><td><b>${esc(sel ? "Point " + u.name : "Area Head " + u.name)}</b></td><td>${u.target !== null ? jt(u.target) : "—"}</td><td>${jt(u.amount)}</td><td class="ov2-tag ${achCls(u.ach)}">${pct(u.ach)}</td><td>${u.gap !== null ? jt(u.gap) : "—"}</td><td>${int(u.noa)}</td><td>${pct(forecastOf(u) !== null && u.target ? forecastOf(u) / u.target : null)}</td><td><span class="status ${badgeOf(u)[1]}">${badgeOf(u)[0]}</span></td></tr>`).join("");
    return `<div class="filters">${periodSelect()}${areaSelect("area", "Semua Area Head")}</div>
<div class="muted" style="margin:2px 0 12px">${esc(title)} · Periode ${esc(D.meta.periodLabel)} · Data Kp Daily ${esc(D.meta.asOfDate || "-")}</div>
<div class="grid cards">${card("TARGET DISBURSEMENT", T.target !== null ? rpM(T.target) : "—", T.target === null ? "Target belum terbaca" : "Target Google Sheets")}${card("REALISASI DISBURSEMENT", rpM(T.amount), `${int(T.noa)} NOA`)}${card("ACHIEVEMENT", pct(T.ach), "Realisasi vs target", achCls(T.ach))}${card("GAP TARGET", T.gap !== null ? rpM(T.gap) : "—", "Target − realisasi")}</div><br>
<div class="grid two">${panel("Disbursement Achievement · Target vs Actual", groupBars(list.map(u => ({ label: u.name, a: u.amount, b: u.target })), "Actual", "Target"))}${panel("Forecast Pencapaian Disbursement · End Period", groupBars(list.map(u => ({ label: u.name, a: forecastOf(u), b: u.target })), "Proyeksi", "Target") + `<div class="note">Proyeksi linier = realisasi ÷ ${elapsed()} hari berjalan × ${days()} hari. Total proyeksi ${F !== null ? rpM(F) : "—"}.</div>`)}</div><br>
<div class="grid two"><div class="grid cards" style="grid-template-columns:repeat(2,1fr)">${card("SUDAH CAIR", `${int(T.st.paid.n)} NOA`, rpJt(T.st.paid.a))}${card("MENUNGGU PENCAIRAN", `${int(T.st.wait.n)} NOA`, rpJt(T.st.wait.a))}${card("GAGAL DICAIRKAN", `${int(T.st.fail.n)} NOA`, `${rpJt(T.st.fail.a)} · tidak dihitung`)}${card("LOAN PAID (RR CURRENT)", lp ? pct(lpRR, 2) : NA, lp ? `Cutoff ${esc(lp.cutoff || "-")}` : "Snapshot Current belum ada")}</div>
<div class="grid cards" style="grid-template-columns:repeat(2,1fr)">${card("NTB (NEW LOAN)", `${int(T.st.ntb.n)} NOA`, rpJt(T.st.ntb.a))}${card("ETB (SUBSEQUENT)", `${int(T.st.etb.n)} NOA`, rpJt(T.st.etb.a))}${card("PQI", NA, "Butuh histori mingguan")}${card("REVENUE / COST / PROFIT", NA, "Belum ada sumber data")}</div></div><br>
${panel(sel ? `Mapping Point · Area Head ${esc(S.area)}` : "Summary Performance Seluruh Area Head", `<div style="overflow:auto"><table><thead><tr><th>${sel ? "Point" : "Area Head"}</th><th>Target (jt)</th><th>Realisasi (jt)</th><th>Achv.</th><th>Gap (jt)</th><th>NOA</th><th>Forecast Achv.</th><th>Status</th></tr></thead><tbody>${rows}<tr class="tot"><td>Total</td><td>${T.target !== null ? jt(T.target) : "—"}</td><td>${jt(T.amount)}</td><td>${pct(T.ach)}</td><td>${T.gap !== null ? jt(T.gap) : "—"}</td><td>${int(T.noa)}</td><td>${pct(F !== null && T.target ? F / T.target : null)}</td><td></td></tr></tbody></table></div><div class="note">Status membandingkan realisasi dengan target pro-rata sampai tanggal data (On Track ≥ 100%, Monitor ≥ 90%, selain itu Need Focus).</div>`)}
${sel ? "" : `<div class="notice" style="margin-top:12px">Pilih salah satu Area Head pada filter untuk menampilkan mapping Point di bawah tanggung jawabnya.</div>`}`;
  }

  function pointPage() {
    const areaList = S.area ? [areaByName(S.area)].filter(Boolean) : D.areas;
    const pts = areaList.flatMap(a => a.points.map(p => ({ ...p, areaName: a.name })));
    const show = pts.filter(p => !S.point || p.name === S.point), T = sumUnits(show);
    const lp = D.loanPaid, lpRR = S.area ? areaByName(S.area)?.loanPaid?.rr : lp?.regional?.rr;
    const F = T.amount && elapsed() > 0 ? T.amount / elapsed() * days() : null;
    const cards = pts.map(p => { const b = badgeOf(p), pace = paceOf(p); return `<div class="pcard ${S.point === p.name ? "selected" : ""}" data-act="pcard" data-point="${esc(p.name)}" data-area="${esc(p.areaName)}"><div class="top"><div><div class="lbl">${esc(p.areaName)}</div><h3>${esc(p.name)}</h3></div><span class="badge ${b[1]}">${b[0]}</span></div><div class="metrics"><div><small>Disb. Achv.</small><b>${pct(p.ach)}</b></div><div><small>NOA</small><b>${int(p.noa)}</b></div><div><small>Plafond</small><b>${jt(p.amount)} jt</b></div></div><div class="bar ${b[1]}"><i style="width:${Math.min(p.ach || 0, 1.2) / 1.2 * 100}%"></i></div><div class="note">Target ${p.target !== null ? rpJt(p.target) : "—"} · Forecast ${pct(forecastOf(p) !== null && p.target ? forecastOf(p) / p.target : null)} · ${p.bpCount} BP aktif${pace !== null ? ` · Pace ${pct(pace, 0)}` : ""}</div></div>`; }).join("");
    let bpHtml;
    if (!D.meta.hasBp) bpHtml = `<div class="empty">Snapshot Kp Daily belum memuat nama BP. Kirim ulang file Kp Daily ke VEBS, lalu muat ulang dashboard.</div>`;
    else {
      const set = new Set(show.map(p => p.areaName + "|" + p.name));
      const rows = D.bps.filter(b => set.has(b.area + "|" + b.point));
      const ptAmt = new Map(pts.map(p => [p.areaName + "|" + p.name, p.amount]));
      bpHtml = `<div style="overflow:auto"><table><thead><tr><th>No</th><th>Nama BP</th><th>Area</th><th>Point</th><th>NOA</th><th>Plafond (jt)</th><th>Cair</th><th>Menunggu</th><th>Gagal</th><th>NTB</th><th>ETB</th><th>Share Point</th></tr></thead><tbody>${rows.map((b, i) => `<tr><td>${i + 1}</td><td><b>${esc(b.name)}</b></td><td>${esc(b.area)}</td><td>${esc(b.point)}</td><td>${int(b.noa)}</td><td>${jt(b.amount)}</td><td>${int(b.st.paid.n)}</td><td>${int(b.st.wait.n)}</td><td>${int(b.st.fail.n)}</td><td>${int(b.st.ntb.n)}</td><td>${int(b.st.etb.n)}</td><td>${pct(ptAmt.get(b.area + "|" + b.point) ? b.amount / ptAmt.get(b.area + "|" + b.point) : null)}</td></tr>`).join("") || `<tr><td colspan="12" class="empty">Tidak ada BP pada filter ini.</td></tr>`}</tbody></table></div><div class="note">Target per BP belum ada di sumber data, jadi achievement BP tidak ditampilkan.</div>`;
    }
    return `<div class="filters">${periodSelect()}${areaSelect("area", "Pilih Area · Semua Area")}${pointSelect()}</div>
<div class="sect"><h2>01 / AREA PERFORMANCE SNAPSHOT</h2><span>Cakupan: ${S.area ? esc(S.area) : `seluruh ${D.areas.length} Area`}${S.point ? " · " + esc(S.point) : ""}</span></div>
<div class="grid five">${card("POINT KELOLAAN", int(pts.length), "Dalam Area terpilih")}${card("DISB. ACHV.", pct(T.ach), "Actual vs target", achCls(T.ach))}${card("PQI", NA, "Belum terhubung")}${card("LOAN PAID", lp ? pct(lpRR, 2) : NA, lp ? "RR Current" : "Snapshot Current belum ada")}${card("FORECAST ACHV.", pct(F !== null && T.target ? F / T.target : null), "Proyeksi linier akhir periode")}</div>
<div class="sect"><h2>02 / POINT KELOLAAN</h2><span>Klik kartu untuk memfilter BP · status dibanding target pro-rata</span></div><div class="pcards">${cards || `<div class="empty">Tidak ada Point pada filter ini.</div>`}</div>
<div class="sect"><h2>03 / BP PERFORMANCE</h2><span>${S.point ? "BP kelolaan " + esc(S.point) : S.area ? "Seluruh BP " + esc(S.area) : "Seluruh BP · Semua Area"}</span></div>${panel("Daftar BP", bpHtml)}`;
  }

  function pipelinePage() {
    const list = S.point && S.area ? currentUnits() : S.area ? (areaByName(S.area)?.points || []) : D.areas, T = sumUnits(list);
    const all = allN(T) || (T.noa + T.st.fail.n), pass = T.noa, paid = T.st.paid.n, apAmt = T.amount + T.st.fail.a;
    const rate = (a, b) => b ? pct(a / b) : "—";
    const steps = [["Approve UK (jadwal cair periode ini)", all, 100], ["Tidak gagal (Menunggu + Sudah Cair)", pass, all ? pass / all * 100 : 0], ["Sudah Cair", paid, all ? paid / all * 100 : 0]];
    const ws = dailySeries();
    const rows = list.map(u => `<tr class="click" data-act="pipeRow" data-name="${esc(u.name)}"><td><b>${esc(u.name)}</b></td><td>${int(allN(u))}</td><td>${rpJt(u.amount + st(u, "fail").a)}</td><td>${int(st(u, "wait").n)}</td><td>${int(st(u, "paid").n)}</td><td>${int(failN(u))}</td><td>${u.target !== null ? rpJt(u.target) : "—"}</td><td>${rpJt(u.amount)}</td><td>${pct(u.ach)}</td><td>${u.gap !== null ? rpJt(u.gap) : "—"}</td></tr>`).join("");
    const detail = S.area ? (areaByName(S.area)?.points || []).filter(p => !S.point || p.name === S.point) : null;
    return `<div class="filters">${periodSelect()}${areaSelect("area", "Semua Area")}${pointSelect()}<button class="btn" data-act="csv">Download CSV</button></div>
<div class="grid cards">${card("APPROVE UK (NOA)", int(all), "Loan dengan jadwal cair di periode ini")}${card("PLAFOND APPROVE UK", rpM(apAmt), "Termasuk yang gagal dicairkan")}${card("MENUNGGU / SUDAH CAIR", `${int(T.st.wait.n)} / ${int(paid)}`, "NOA")}${card("REALISASI (DIHITUNG)", rpM(T.amount), T.target ? `Target ${rpM(T.target)} · Achv. ${pct(T.ach)}` : "Target belum terbaca")}</div><br>
<div class="grid two">${panel("Pipeline Funnel · Perjalanan Loan", steps.map(x => `<div style="margin:13px 0"><div style="display:flex;justify-content:space-between;font-size:11px;margin-bottom:6px"><b>${x[0]}</b><span class="muted">${int(x[1])} NOA · ${pct(x[2] / 100)}</span></div><div style="height:13px;background:#1b3c42;border-radius:10px;overflow:hidden"><div style="width:${x[2]}%;height:100%;background:linear-gradient(90deg,#238e91,#69e0d4);border-radius:10px"></div></div></div>`).join("") + `<p class="muted">Pipeline input sebelum Approve UK belum ada di Kp Daily, jadi funnel dimulai dari Approve UK. Gagal Dicairkan: ${int(T.st.fail.n)} NOA.</p>`)}
${panel("Target vs Realisasi Disbursement", `${legend([["Realisasi", "#62d9d4"], ["Target (pro-rata)", "#e9bd59"]])}${lineChart(ws.labels, [{ color: "#62d9d4", values: ws.actual, dots: true }, { color: "#e9bd59", values: ws.pace, width: 2, dash: "5 4" }], 500, 190)}<div class="muted">Target bulan ${T.target ? rpM(T.target) : "—"} · Realisasi ${rpM(T.amount)} · Gap ${T.gap !== null ? rpM(T.gap) : "—"}</div>`)}</div><br>
<div class="grid three">${card("APPROVE → TIDAK GAGAL", rate(pass, all), `${int(pass)} dari ${int(all)} NOA`)}${card("TIDAK GAGAL → SUDAH CAIR", rate(paid, pass), `${int(paid)} dari ${int(pass)} NOA`)}${card("APPROVE → SUDAH CAIR", rate(paid, all), `${int(paid)} dari ${int(all)} NOA`)}</div><br>
${panel(`Pipeline &amp; Target vs Realisasi per ${S.area ? "Point" : "Area"}`, `<div class="tools"><input id="pipeSearch" class="control" placeholder="Cari Area / Point..." data-act="search"><span class="muted">Klik baris Area untuk melihat ringkasan Point</span></div><div style="overflow:auto"><table id="pipeTable"><thead><tr><th>${S.area ? "Point" : "Area"}</th><th>Approve NOA</th><th>Approve Plafond</th><th>Menunggu</th><th>Sudah Cair</th><th>Gagal</th><th>Target</th><th>Actual</th><th>Achv.</th><th>Gap</th></tr></thead><tbody>${rows}</tbody></table></div>`)}<br>
${panel("Point Contribution · Area Terpilih", detail ? `<div class="muted" style="margin-bottom:10px">Area: <b style="color:#9cebe6">${esc(S.area)}</b> · ${S.point ? "Point terpilih: " + esc(S.point) : "Seluruh Point kelolaan"}</div><table><thead><tr><th>Point</th><th>Approve NOA</th><th>Plafond</th><th>Menunggu</th><th>Sudah Cair</th><th>Actual</th><th>Achv.</th></tr></thead><tbody>${detail.map(p => `<tr><td><b>${esc(p.name)}</b></td><td>${int(allN(p))}</td><td>${rpJt(p.amount + st(p, "fail").a)}</td><td>${int(st(p, "wait").n)}</td><td>${int(st(p, "paid").n)}</td><td>${rpJt(p.amount)}</td><td>${pct(p.ach)}</td></tr>`).join("")}</tbody></table>` : `<div class="notice">Pilih Area pada filter atau klik baris Area untuk menampilkan pipeline dan realisasi Point kelolaannya.</div>`)}`;
  }

  function productivityPage() {
    if (!D.meta.hasBp) return `<div class="empty">Snapshot Kp Daily belum memuat nama BP. Kirim ulang file Kp Daily ke VEBS, lalu muat ulang dashboard.</div>`;
    const lp = D.loanPaid;
    const rows = D.bps.filter(b => (!S.area || b.area === S.area) && (!S.point || b.point === S.point));
    const active = rows.filter(b => b.noa > 0), noa = rows.reduce((s, b) => s + b.noa, 0), amt = rows.reduce((s, b) => s + b.amount, 0);
    const sortedNoa = active.map(b => b.noa).sort((a, b) => a - b), median = sortedNoa.length ? (sortedNoa.length % 2 ? sortedNoa[(sortedNoa.length - 1) / 2] : (sortedNoa[sortedNoa.length / 2 - 1] + sortedNoa[sortedNoa.length / 2]) / 2) : 0;
    const top10 = [...active].sort((a, b) => b.amount - a.amount).slice(0, 10).reduce((s, b) => s + b.amount, 0);
    const buckets = [["1–2 NOA", 1, 2], ["3–5 NOA", 3, 5], ["6–10 NOA", 6, 10], ["11–20 NOA", 11, 20], ["> 20 NOA", 21, 1e9]].map(([l, a, b]) => ({ label: l, n: active.filter(x => x.noa >= a && x.noa <= b).length }));
    const bmax = Math.max(...buckets.map(b => b.n), 1);
    const body = rows.map((b, i) => `<tr class="click" data-act="bpRow" data-idx="${D.bps.indexOf(b)}" data-area="${esc(b.area)}" data-point="${esc(b.point)}" data-name="${esc(b.name)}"><td>${i + 1}</td><td><b>${esc(b.name)}</b></td><td>${esc(b.area)}</td><td>${esc(b.point)}</td><td>${int(b.noa)}</td><td>${jt(b.amount)}</td><td>${b.noa ? jt(b.amount / b.noa) : "—"}</td><td>${int(b.st.paid.n)}</td><td>${int(b.st.wait.n)}</td><td>${int(b.st.fail.n)}</td><td>${int(b.st.ntb.n)}</td><td>${int(b.st.etb.n)}</td></tr>`).join("");
    return `<div class="filters">${periodSelect()}${areaSelect("area", "Semua Area")}${pointSelect()}<input id="prodSearch" class="control" placeholder="Cari nama BP..." data-act="search"></div>
<div class="grid four">${card("TOTAL BP AKTIF", int(active.length), "BP dengan ≥ 1 NOA dihitung")}${card("TOTAL NOA CAIR", int(noa), "Sudah Cair + Menunggu")}${card("TOTAL PLAFOND", rpM(amt), "Realisasi dihitung")}${card("RATA-RATA NOA / BP", active.length ? nf(1).format(noa / active.length) : "—", `Median ${nf(1).format(median)} NOA`)}${card("LOAN PAID", lp ? pct(lp.regional?.rr, 2) : NA, lp ? "RR Current regional" : "Snapshot Current belum ada")}${card("RR DPD 1–30 REGIONAL", lp?.buckets?.dpd1_30 ? pct(lp.buckets.dpd1_30.rr, 2) : NA, lp?.buckets?.dpd1_30 ? `Cutoff ${esc(lp.buckets.dpd1_30.cutoff || "-")}` : "Snapshot DPD 1–30 belum ada")}${card("TOTAL REVENUE", NA, "Belum ada sumber data")}${card("NET PROFIT", NA, "Belum ada sumber data")}</div>
<div class="grid two" style="margin-top:13px">${panel("Disbursement Productivity · Distribusi NOA per BP", hbars(buckets.map(b => ({ label: b.label, v: b.n, max: bmax, n: b.n })), r => `${r.n} BP`) + `<div class="note">Jumlah BP menurut banyaknya NOA yang dihitung pada periode ini.</div>`)}
${panel("Ringkasan Produktivitas", `<div class="eval"><div><b>Konsentrasi Top 10 BP</b><small>${amt ? pct(top10 / amt) : "—"} dari total plafond berasal dari 10 BP teratas.</small></div><div><b>BP tanpa pencairan dihitung</b><small>${int(rows.length - active.length)} BP hanya punya loan Gagal Dicairkan atau belum ada NOA.</small></div><div><b>Klasifikasi BP (Excellent / Good / Need Improvement)</b><small>Belum bisa dibuat: target per BP dan aturan klasifikasinya belum ada di sumber data.</small></div></div>`)}</div><br>
${panel("BP Performance Scorecard · Output Disbursement per BP", `<div class="muted" style="margin-bottom:10px">Diurutkan menurut plafond. Klik baris BP untuk rincian. Kolom Loan Paid, PQI, Revenue, Cost, dan Profit per BP belum tersedia di sumber data.</div><div style="overflow:auto"><table id="prodTable"><thead><tr><th>Rank</th><th>Nama BP</th><th>Area</th><th>Point</th><th>NOA</th><th>Plafond (jt)</th><th>Rata-rata (jt)</th><th>Cair</th><th>Menunggu</th><th>Gagal</th><th>NTB</th><th>ETB</th></tr></thead><tbody>${body}</tbody></table></div><div id="prodDetail" class="notice" style="margin-top:12px">Pilih salah satu BP untuk melihat rincian.</div>`)}`;
  }

  function dataPage() {
    const m = D.meta, lp = D.loanPaid;
    const src = (name, ok, line) => `<div class="srcrow"><div><b>${name}</b><small>${line}</small></div><span class="status ${ok ? "" : "off"}">${ok ? "Terhubung" : "Belum terhubung"}</span></div>`;
    const units = D.areas.reduce((s, a) => s + a.points.length, 0);
    return `<div class="grid two">${panel("Detail Sumber Data", `<div class="kv"><span>File Kp Daily</span><b>${esc(m.source.fileName || "-")}</b><span>Diterima VEBS</span><b>${esc(fmtTs(m.source.savedAt))}</b><span>Baris Jatim 5 tersimpan</span><b>${int(m.source.rowCount)}</b><span>Baris periode ${esc(m.periodLabel)}</span><b>${int(m.rowsInPeriod)}</b><span>Rentang approve UK</span><b>${m.approveRange ? esc(m.approveRange.from) + " s/d " + esc(m.approveRange.to) : "-"}</b><span>Periode tersedia</span><b>${m.periods.map(p => esc(p.label)).join(", ") || "-"}</b><span>Area / Point</span><b>${D.areas.length} Area · ${units} Point</b><span>BP tanpa nama</span><b>${m.hasBp ? int(m.rowsWithoutBp) + " baris" : "Snapshot belum memuat kolom BP"}</b></div><div class="note">Data diperbarui dengan mengirim file Kp Daily ke VEBS di WhatsApp. Upload lewat web belum diaktifkan.</div>`)}
${panel("Data Source Status", `${src("KP Daily", true, `Snapshot terakhir ${esc(fmtTs(m.source.savedAt))}`)}${src("Target", m.hasTarget, m.hasTarget ? "Google Sheets · tab Target bulan berjalan" : esc(m.targetError || "Tab target belum terbaca"))}${src("Repayment Current", !!lp?.buckets?.current, lp?.buckets?.current ? `${int(lp.buckets.current.total)} loan · cutoff ${esc(lp.buckets.current.cutoff || "-")}` : "Snapshot Current belum tersedia")}${src("DPD 1–30", !!lp?.buckets?.dpd1_30, lp?.buckets?.dpd1_30 ? `${int(lp.buckets.dpd1_30.total)} loan · cutoff ${esc(lp.buckets.dpd1_30.cutoff || "-")}` : "Snapshot belum tersedia")}${src("DPD 31–60", !!lp?.buckets?.dpd31_60, lp?.buckets?.dpd31_60 ? `${int(lp.buckets.dpd31_60.total)} loan · cutoff ${esc(lp.buckets.dpd31_60.cutoff || "-")}` : "Snapshot belum tersedia")}${src("DPD 61–90", !!lp?.buckets?.dpd61_90, lp?.buckets?.dpd61_90 ? `${int(lp.buckets.dpd61_90.total)} loan · cutoff ${esc(lp.buckets.dpd61_90.cutoff || "-")}` : "Snapshot belum tersedia")}${src("Pipeline input", false, "Belum ada sumber sebelum Approve UK")}${src("Master Area / Point / BP", true, "Diturunkan dari Kp Daily dan daftar target")}${src("PQI / Revenue / Cost", false, "Belum ada sumber data")}`)}</div>`;
  }
  const usersPage = () => panel("User Management", `<div class="tools"><span class="muted">Akses dashboard saat ini memakai token rahasia (variable DASHBOARD_TOKEN di Railway).</span></div><table><thead><tr><th>Nama</th><th>Akses</th><th>Role</th><th>Status</th></tr></thead><tbody><tr><td>Pemegang token</td><td>Link dashboard + token</td><td>Owner</td><td><span class="status">Aktif</span></td></tr></tbody></table><div class="notice" style="margin-top:12px">Multi-user dan role (Owner / Area Head / Point / BP) belum dibuat. Perlu keputusan daftar user dan hak akses sebelum diaktifkan.</div>`);
  const settingsPage = () => { let auto = false; try { auto = localStorage.getItem("dashAuto") === "1"; } catch (e) { /* storage diblokir */ } return `<div class="grid two">${panel("System Settings", [["Regional Name", "Jawa Timur 5"], ["Timezone", "Asia/Jakarta (WIB)"], ["Currency", "IDR (Rp)"], ["Default Period", "Bulan berjalan (atau bulan terbaru di data)"]].map(x => `<p class="muted">${x[0]}<input class="control" value="${esc(x[1])}" readonly style="display:block;width:100%;margin-top:5px"></p>`).join("") + `<div class="note">Nilai ini bersifat informasi (read-only).</div>`)}${panel("Display Preferences", `<p><label><input type="checkbox" id="autoRefresh" data-act="auto"${auto ? " checked" : ""}> Auto refresh data tiap 5 menit</label></p><p><label><input type="checkbox" checked disabled> Dark futuristic theme</label></p><p><label><input type="checkbox" checked disabled> Tampilkan seluruh ${D.areas.length} Area</label></p>`)}</div>`; };

  function fmtTs(iso) {
    if (!iso) return "-";
    try { return new Intl.DateTimeFormat("id-ID", { timeZone: "Asia/Jakarta", day: "2-digit", month: "short", year: "numeric", hour: "2-digit", minute: "2-digit", hourCycle: "h23" }).format(new Date(iso)) + " WIB"; } catch (e) { return String(iso); }
  }

  // ---------- render & event ----------
  function render() {
    const [t, d] = PAGES[S.page];
    $("title").textContent = t; $("desc").textContent = d; $("crumb").textContent = t;
    document.querySelectorAll(".nav button").forEach(b => b.classList.toggle("active", b.dataset.p === S.page));
    $("side").classList.remove("open");
    const box = $("content");
    if (S.loading && !D) { box.innerHTML = `<div class="loading">Memuat data…</div>`; return; }
    if (S.error) { box.innerHTML = `<div class="empty">${esc(S.error)}</div>`; $("liveTag").textContent = "● TIDAK ADA DATA"; return; }
    $("liveTag").textContent = "● DATA NYATA · Kp Daily";
    $("srcTag").textContent = `Kp Daily ${D.meta.asOfDate || "-"} · ${D.meta.periodLabel}`;
    box.innerHTML = { overview, area: areaPage, point: pointPage, pipeline: pipelinePage, productivity: productivityPage, data: dataPage, users: usersPage, settings: settingsPage }[S.page]();
  }
  function go(page) { S.page = page; if (page !== "point" && page !== "pipeline" && page !== "productivity" && page !== "area") { S.area = ""; S.point = ""; } render(); window.scrollTo(0, 0); }
  async function load(period) {
    if (window.__DASH_DATA__) { D = window.__DASH_DATA__; S.loading = false; render(); return; }
    S.loading = true;
    try {
      const res = await fetch(`/dashboard/data${period ? `?period=${encodeURIComponent(period)}` : ""}`, { credentials: "same-origin", cache: "no-store" });
      if (res.status === 401) throw new Error("Sesi berakhir. Buka kembali link dashboard yang memakai token.");
      const json = await res.json();
      if (json.empty) { S.error = json.message; D = null; } else if (json.error || !res.ok) throw new Error(json.error || "Data gagal dimuat.");
      else { D = json; S.error = ""; }
    } catch (e) { S.error = String(e.message || e); D = null; }
    S.loading = false; render();
  }
  function csv() {
    const t = $("pipeTable"); if (!t) return;
    const text = [...t.querySelectorAll("tr")].filter(r => r.style.display !== "none").map(r => [...r.children].map(c => '"' + c.innerText.replace(/"/g, '""') + '"').join(",")).join("\n");
    const a = document.createElement("a"); a.href = URL.createObjectURL(new Blob([text], { type: "text/csv" })); a.download = `pipeline_target_realisasi_${D.meta.period}.csv`; a.click(); URL.revokeObjectURL(a.href); msg("CSV berhasil diekspor");
  }
  function bpDetail(b) {
    const share = D.areas.flatMap(a => a.points).find(p => p.name === b.point);
    $("prodDetail").innerHTML = `<b>${esc(b.name)}</b> · ${esc(b.area)} / ${esc(b.point)}<div class="grid four" style="margin-top:12px">${card("NOA DIHITUNG", `${int(b.noa)} NOA`)}${card("PLAFOND", rpJt(b.amount), b.noa ? `Rata-rata ${jt(b.amount / b.noa)} jt / loan` : "")}${card("SUDAH CAIR / MENUNGGU", `${int(b.st.paid.n)} / ${int(b.st.wait.n)}`)}${card("GAGAL DICAIRKAN", `${int(b.st.fail.n)} NOA`, rpJt(b.st.fail.a))}${card("NTB", `${int(b.st.ntb.n)} NOA`, rpJt(b.st.ntb.a))}${card("ETB", `${int(b.st.etb.n)} NOA`, rpJt(b.st.etb.a))}${card("SHARE POINT", share && share.amount ? pct(b.amount / share.amount) : "—", "Plafond BP ÷ plafond Point")}</div>`;
  }
  document.addEventListener("click", e => {
    const nav = e.target.closest(".nav button"); if (nav) return go(nav.dataset.p);
    if (e.target.closest("#menuBtn")) return $("side").classList.toggle("open");
    const el = e.target.closest("[data-act]"); if (!el || !D) return;
    const act = el.dataset.act;
    if (act === "pcard") { S.point = S.point === el.dataset.point ? "" : el.dataset.point; S.area = el.dataset.area; render(); }
    else if (act === "pipeRow") { if (!S.area) { S.area = el.dataset.name; S.point = ""; render(); } }
    else if (act === "bpRow") { const b = D.bps[Number(el.dataset.idx)]; if (b) bpDetail(b); }
    else if (act === "csv") csv();
  });
  document.addEventListener("change", e => {
    const el = e.target.closest("[data-act]"); if (!el || !D && !window.__DASH_DATA__) return;
    const act = el.dataset.act;
    if (act === "period") { S.area = ""; S.point = ""; load(el.value); }
    else if (act === "area") { S.area = el.value; S.point = ""; render(); }
    else if (act === "pointSel") { S.point = el.value; render(); }
    else if (act === "auto") { try { localStorage.setItem("dashAuto", el.checked ? "1" : "0"); } catch (err) { /* abaikan */ } setupTimer(); msg(el.checked ? "Auto refresh aktif" : "Auto refresh dimatikan"); }
  });
  document.addEventListener("input", e => {
    const el = e.target.closest('[data-act="search"]'); if (!el) return;
    const q = el.value.toLowerCase(), table = $("prodTable") || $("pipeTable");
    if (table) table.querySelectorAll("tbody tr").forEach(r => { r.style.display = r.innerText.toLowerCase().includes(q) ? "" : "none"; });
  });
  function setupTimer() {
    clearInterval(timer); timer = null;
    let on = false; try { on = localStorage.getItem("dashAuto") === "1"; } catch (e) { /* abaikan */ }
    if (on && !window.__DASH_DATA__) timer = setInterval(() => load(D?.meta?.period), 5 * 60 * 1000);
  }
  setupTimer(); load();
})();