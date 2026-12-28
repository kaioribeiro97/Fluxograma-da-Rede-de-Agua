// =========================================================================
// REDE: equipamentos do SVG e as ligações entre eles (data-conexoes)
// Funciona tanto no SVG exibido quanto num SVG só lido (DOMParser),
// o que permite analisar todas as áreas sem abri-las.
// =========================================================================
import { chave, limparStr } from './util.js';

const ATRIBUTOS_CHAVE = ['data-id', 'data-chave', 'data-nomenclatura', 'data-nomeclatura', 'data-nomenclatura-vrp',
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

// =========================================================================
// REDE GEO: áreas geradas de GeoJSON (ver geojson.js)
// Em vez de seguir data-conexoes, faz o rastreamento de isolamento:
// fecha os nós dos equipamentos escolhidos e vê o que perde ligação com as
// fontes (reservatórios, entradas). Trechos em malha continuam abastecidos.
// =========================================================================
export class RedeGeo extends Rede {
    constructor(raiz) {
        super(raiz);
        this.vizinhos = new Map();   // nó -> Set(nós)
        this.trechos = [];           // { el, nos }
        this.noDoEquip = new Map();  // elemento -> nó
        this.conjuntos = [];         // { el, trechos: Set(ids) }
        const ligar = (a, b) => {
            if (!this.vizinhos.has(a)) this.vizinhos.set(a, new Set());
            if (!this.vizinhos.has(b)) this.vizinhos.set(b, new Set());
            this.vizinhos.get(a).add(b); this.vizinhos.get(b).add(a);
        };
        raiz.querySelectorAll('[data-nos]').forEach(el => {
            const nos = attr(el, 'data-nos').split(/\s+/).filter(Boolean);
            for (let i = 0; i < nos.length - 1; i++) ligar(nos[i], nos[i + 1]);
            this.trechos.push({ el, id: attr(el, 'data-trecho'), nos });
        });
        this.fontes = [];
        this.fechadosNormais = new Set(); // válvulas fechadas no cadastro (limites de setor)
        raiz.querySelectorAll('[data-no]').forEach(el => {
            const no = attr(el, 'data-no');
            this.noDoEquip.set(el, no);
            if (/^(sim|s|true|1)$/i.test(attr(el, 'data-fonte'))) this.fontes.push(no);
            if (attr(el, 'data-fechado-normal') === 'sim' && attr(el, 'data-em-linha') !== 'nao') this.fechadosNormais.add(no);
        });
        raiz.querySelectorAll('[data-trechos]').forEach(el => {
            this.conjuntos.push({ el, trechos: new Set(attr(el, 'data-trechos').split(/\s+/).filter(Boolean)) });
        });
        this.base = this._alcance(new Set());
    }

    _alcance(fechadosManobra) {
        const fechados = new Set([...this.fechadosNormais, ...fechadosManobra]);
        const vistos = new Set(this.fontes.filter(n => !fechados.has(n)));
        const fila = [...vistos];
        while (fila.length) {
            const n = fila.pop();
            for (const m of this.vizinhos.get(n) || []) {
                if (!vistos.has(m) && !fechados.has(m)) { vistos.add(m); fila.push(m); }
            }
        }
        return vistos;
    }

    // Mesmo contrato da Rede: devolve os iniciais + tudo o que fica sem água.
    //   parar(el): equipamento que delimita um setor (balanço): o que depende só dele sai do resultado
    jusante(iniciais, { parar } = {}) {
        const resultado = new Set(iniciais);
        // Ventosas, descargas, câmaras… não interrompem a rede
        const fechados = new Set(iniciais.filter(el => attr(el, 'data-em-linha') !== 'nao')
            .map(el => this.noDoEquip.get(el)).filter(n => n && !this.fechadosNormais.has(n)));
        if (!fechados.size) return resultado;
        const alcance = this._alcance(fechados);
        const perdido = n => this.base.has(n) && !alcance.has(n) && !fechados.has(n);

        const trechosAfetados = new Set();
        this.trechos.forEach(t => { if (t.nos.some(perdido)) { resultado.add(t.el); trechosAfetados.add(t.id); } });
        this.noDoEquip.forEach((no, el) => { if (perdido(no)) resultado.add(el); });
        this.conjuntos.forEach(c => { if ([...c.trechos].some(id => trechosAfetados.has(id))) resultado.add(c.el); });

        if (parar) {
            const ini = new Set(iniciais);
            [...resultado].filter(el => !ini.has(el) && this.noDoEquip.has(el) && parar(el)).forEach(el => {
                this.jusante([el]).forEach(x => { if (x !== el && !ini.has(x)) resultado.delete(x); });
            });
        }
        return resultado;
    }

    // Na malha não há "fornecedor" único: o rastreamento já considera os anéis
    fornecedores() { return new Set(); }
}

// Escolhe o tipo de rede conforme a origem do desenho
export function criarRede(raiz) {
    return raiz.getAttribute && raiz.getAttribute('data-rede') === 'geometria' ? new RedeGeo(raiz) : new Rede(raiz);
}
