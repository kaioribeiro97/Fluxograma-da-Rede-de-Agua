// =========================================================================
// REDE: equipamentos do SVG e as ligações entre eles (data-conexoes)
// Funciona tanto no SVG exibido quanto num SVG só lido (DOMParser),
// o que permite analisar todas as áreas sem abri-las.
// =========================================================================
import { chave, limparStr } from './util.js';

const ATRIBUTOS_CHAVE = ['data-id', 'data-nomenclatura', 'data-nomeclatura', 'data-nomenclatura-vrp',
    'data-nomeclatura-vrp', 'data-nomenclatura-macro', 'data-nomeclatura-macro'];
const SELETOR_CHAVE = ATRIBUTOS_CHAVE.map(a => `[${a}]`).join(',');

const attr = (el, nome) => (el.getAttribute(nome) || '').trim();

// Tolera "nomenclatura" e "nomeclatura"
export function obterDadosElemento(el) {
    if (!el) return { id: '', vrp: '', macro: '', nome: '', equip: '' };
    return {
        id: attr(el, 'data-nomenclatura') || attr(el, 'data-nomeclatura') || attr(el, 'data-id') || attr(el, 'id'),
        vrp: attr(el, 'data-nomenclatura-vrp') || attr(el, 'data-nomeclatura-vrp'),
        macro: attr(el, 'data-nomenclatura-macro') || attr(el, 'data-nomeclatura-macro'),
        nome: attr(el, 'data-nome'),
        equip: attr(el, 'data-equipamento'),
        status: attr(el, 'data-status'),
    };
}

export function ehInterativo(el) {
    return el.classList && el.classList.contains('interactive-element');
}

export function estaDesativado(el) {
    return /DESATIV|FORA|INOPER|PARAD/.test(limparStr(attr(el, 'data-status')));
}

// Código da macro do equipamento (VRP/Macro ou Macro), se houver
export function codigoMacro(el) {
    const info = obterDadosElemento(el);
    if (info.macro) return info.macro.split('/')[0].trim();
    const partes = [info.vrp, info.id].join('/').split('/').map(s => s.trim());
    return partes.find(p => /^VZ\d/i.test(p)) || '';
}

// Nome curto para listas
export function rotuloElemento(el) {
    const info = obterDadosElemento(el);
    return info.nome || info.id || attr(el, 'data-id') || '(sem nome)';
}

function chavesDoElemento(el) {
    const ks = new Set();
    for (const a of ATRIBUTOS_CHAVE) {
        const v = attr(el, a);
        if (!v || /^-+$/.test(v)) continue;
        ks.add(chave(v));
        v.split('/').forEach(p => { if (p.trim()) ks.add(chave(p)); });
    }
    return ks;
}

function tokensConexao(el) {
    const bruto = [attr(el, 'data-conexoes'), attr(el, 'data-vrps-conectadas')].join(',');
    return bruto.split(',').map(s => s.trim()).filter(c => c && !/^-+$/.test(c)).map(chave);
}

export class Rede {
    constructor(raiz) {
        this.raiz = raiz;
        this.porChave = new Map();     // chave -> [elementos]
        this.chaves = new Map();       // elemento -> Set(chaves)
        this.saidas = new Map();       // elemento -> [tokens a jusante]
        this.entradas = new Map();     // chave -> Set(elementos que apontam para ela)
        raiz.querySelectorAll(SELETOR_CHAVE).forEach(el => this._indexar(el));
        raiz.querySelectorAll('[data-conexoes],[data-vrps-conectadas]').forEach(el => {
            if (!this.chaves.has(el)) this._indexar(el);
        });
    }

    _indexar(el) {
        const ks = chavesDoElemento(el);
        this.chaves.set(el, ks);
        ks.forEach(k => { if (!this.porChave.has(k)) this.porChave.set(k, []); this.porChave.get(k).push(el); });
        const tk = tokensConexao(el);
        this.saidas.set(el, tk);
        tk.forEach(t => {
            if (!this.entradas.has(t)) this.entradas.set(t, new Set());
            this.entradas.get(t).add(el);
            // "A/B" também vale para A e para B
            if (!this.porChave.has(t) && t.includes('/')) {
                t.split('/').forEach(p => {
                    if (!p) return;
                    if (!this.entradas.has(p)) this.entradas.set(p, new Set());
                    this.entradas.get(p).add(el);
                });
            }
        });
    }

    elementosDaChave(k) {
        if (this.porChave.has(k)) return this.porChave.get(k);
        if (k.includes('/')) return k.split('/').flatMap(p => this.porChave.get(p) || []);
        return [];
    }

    interativos() {
        return Array.from(this.raiz.querySelectorAll('.interactive-element'));
    }

    // Percorre a rede para jusante a partir dos elementos dados.
    //   parar(el): se verdadeiro, o elemento é registrado mas a busca não continua por ele
    // Devolve o conjunto de elementos alcançados (os iniciais e os que têm a mesma chave deles incluídos).
    jusante(iniciais, { parar } = {}) {
        const alcancados = new Set();
        const visitadas = new Set();
        const fila = [];
        const iniciaisSet = new Set(iniciais);
        iniciais.forEach(el => {
            (this.chaves.get(el) || new Set()).forEach(k => fila.push(k));
            alcancados.add(el);
            (this.saidas.get(el) || []).forEach(t => fila.push(t));
        });
        while (fila.length) {
            const k = fila.shift();
            if (visitadas.has(k)) continue;
            visitadas.add(k);
            for (const el of this.elementosDaChave(k)) {
                const novo = !alcancados.has(el);
                alcancados.add(el);
                if (!novo && !iniciaisSet.has(el)) continue;
                if (!iniciaisSet.has(el) && parar && parar(el)) continue;
                (this.saidas.get(el) || []).forEach(t => fila.push(t));
            }
        }
        return alcancados;
    }

    // Elementos que apontam (data-conexoes) para o elemento dado
    fornecedores(el) {
        const r = new Set();
        (this.chaves.get(el) || new Set()).forEach(k => (this.entradas.get(k) || new Set()).forEach(f => { if (f !== el) r.add(f); }));
        return r;
    }

    // Caixas de área atendida: retângulos/caminhos com data-id que não são equipamentos
    ehCaixaDeArea(el) {
        if (ehInterativo(el)) return false;
        const tag = el.tagName.toLowerCase();
        return (tag === 'rect' || tag === 'path') && !!attr(el, 'data-id') && !el.closest('.interactive-element');
    }
}

// Equipamento interativo que contém (ou é) o elemento
export function equipamentoDe(el) {
    return el.closest ? el.closest('.interactive-element') : null;
}
