// Funções auxiliares usadas por vários módulos

export const SVG_NS = 'http://www.w3.org/2000/svg';

// Normalização sem acentos e maiúscula
export function limparStr(s) {
    if (!s) return '';
    return s.toString().normalize('NFD').replace(/[̀-ͯ]/g, '').trim().toUpperCase();
}

// Chave usada para ligar equipamentos: também ignora espaços internos ("VRP. VCP.033")
export function chave(s) {
    return limparStr(s).replace(/\s+/g, '');
}

export function escaparHtml(v) {
    return String(v ?? '').replace(/[&<>"']/g, c => ({ '&': '&amp;', '<': '&lt;', '>': '&gt;', '"': '&quot;', "'": '&#39;' }[c]));
}

const fmtCache = {};
export function fmtNum(v, casas = 1) {
    if (v === null || v === undefined || Number.isNaN(v)) return '—';
    if (!fmtCache[casas]) fmtCache[casas] = new Intl.NumberFormat('pt-BR', { minimumFractionDigits: casas, maximumFractionDigits: casas });
    return fmtCache[casas].format(v);
}

const p2 = n => String(n).padStart(2, '0');
export function fmtDataHora(d) {
    return d ? `${p2(d.getDate())}/${p2(d.getMonth() + 1)} ${p2(d.getHours())}:${p2(d.getMinutes())}` : '—';
}
export function fmtDataHoraCompleta(d) {
    return d ? `${p2(d.getDate())}/${p2(d.getMonth() + 1)}/${d.getFullYear()} ${p2(d.getHours())}:${p2(d.getMinutes())}` : '—';
}
export function fmtIso(d) {
    return `${d.getFullYear()}-${p2(d.getMonth() + 1)}-${p2(d.getDate())} ${p2(d.getHours())}:${p2(d.getMinutes())}`;
}
export function chaveDia(d) {
    return `${d.getFullYear()}-${p2(d.getMonth() + 1)}-${p2(d.getDate())}`;
}

// "2026-12-08T08:00:00" no horário local (sem conversão de fuso)
export function lerDataLocal(s) {
    const m = /^(\d{4})-(\d{2})-(\d{2})[T ](\d{2}):(\d{2})(?::(\d{2}))?/.exec(s || '');
    if (!m) return null;
    return new Date(+m[1], +m[2] - 1, +m[3], +m[4], +m[5], +(m[6] || 0));
}

export function svgNovo(tag, attrs = {}) {
    const n = document.createElementNS(SVG_NS, tag);
    Object.entries(attrs).forEach(([k, v]) => n.setAttribute(k, v));
    return n;
}

// Caixa do elemento (minX, maxX, minY, maxY) no sistema de coordenadas da raiz do SVG
export function caixaNaRaiz(svg, el) {
    // Componentes das áreas em GeoJSON: mede só o ícone, sem o nome ao lado
    const icone = el.querySelector && el.querySelector('.geo-caixa');
    if (icone) el = icone;
    let bb;
    try { bb = el.getBBox(); } catch (e) { return null; }
    if (!bb || (!bb.width && !bb.height)) return null;
    const ctmSvg = svg.getScreenCTM(), ctmEl = el.getScreenCTM();
    if (!ctmSvg || !ctmEl) return null;
    const m = ctmSvg.inverse().multiply(ctmEl);
    const pts = [[bb.x, bb.y], [bb.x + bb.width, bb.y], [bb.x, bb.y + bb.height], [bb.x + bb.width, bb.y + bb.height]]
        .map(([x, y]) => { const p = svg.createSVGPoint(); p.x = x; p.y = y; return p.matrixTransform(m); });
    const xs = pts.map(p => p.x), ys = pts.map(p => p.y);
    return { minX: Math.min(...xs), maxX: Math.max(...xs), minY: Math.min(...ys), maxY: Math.max(...ys) };
}

export function baixarArquivo(nome, conteudo, tipo = 'text/csv;charset=utf-8;') {
    const blob = conteudo instanceof Blob ? conteudo : new Blob([tipo.startsWith('text/csv') ? '﻿' + conteudo : conteudo], { type: tipo });
    const url = URL.createObjectURL(blob);
    const a = document.createElement('a');
    a.href = url; a.download = nome;
    document.body.appendChild(a); a.click(); a.remove();
    setTimeout(() => URL.revokeObjectURL(url), 1000);
}

export function nomeArquivo(s) {
    return String(s || 'arquivo').normalize('NFD').replace(/[̀-ͯ]/g, '').replace(/[^a-zA-Z0-9.-]+/g, '_');
}

export function linhaCsv(campos) {
    return campos.map(c => {
        if (typeof c === 'number') return String(c).replace('.', ',');
        const s = String(c ?? '');
        return /[;"\n]/.test(s) ? `"${s.replace(/"/g, '""')}"` : s;
    }).join(';');
}

export function corCss(nome) {
    return getComputedStyle(document.documentElement).getPropertyValue(nome).trim();
}

export function media(valores) {
    let s = 0, n = 0;
    for (const v of valores) if (v !== null && v !== undefined && !Number.isNaN(v)) { s += v; n++; }
    return n ? s / n : null;
}
