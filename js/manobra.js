// =========================================================================
// SIMULAÇÃO DE MANOBRA
// O usuário "fecha" registros/equipamentos; tudo o que fica a jusante deles
// (seguindo data-conexoes e data-vrps-conectadas) é considerado sem abastecimento.
// =========================================================================
import { mapa, pixelsPorUnidadeMarcas } from './mapa.js';
import { obterDadosElemento, ehInterativo, rotuloElemento } from './rede.js';
import { abrirGaveta, fecharGaveta, definirSubtitulo } from './gaveta.js';
import { svgNovo, caixaNaRaiz, escaparHtml, fmtNum, fmtDataHoraCompleta, baixarArquivo, linhaCsv, nomeArquivo } from './util.js';

const DONO = 'manobra';
let ativo = false;
const fechados = new Set();
let resultado = null;
let cacheTextos = null, cacheTextosSvg = null;
let aoMudarVisibilidade = () => {};

export const manobraAtiva = () => ativo;
export const resultadoManobra = () => resultado;

export function configurarManobra({ aoAbrirFechar }) { aoMudarVisibilidade = aoAbrirFechar; }

export function ativarManobra() {
    ativo = true;
    document.body.classList.add('modo-manobra');
    abrirGaveta(DONO, { titulo: '🔧 Simulação de manobra', aoFechar: () => desativarManobra(true) });
    aoMudarVisibilidade(true);
    recalcular();
}

export function desativarManobra(jaFechouGaveta = false) {
    if (!ativo) return;
    ativo = false;
    document.body.classList.remove('modo-manobra');
    fechados.clear();
    resultado = null;
    limparCamada();
    if (!jaFechouGaveta) fecharGaveta(DONO);
    aoMudarVisibilidade(false);
}

// Troca de área: a simulação recomeça vazia
export function reiniciarManobra() {
    fechados.clear();
    cacheTextos = null;
    if (ativo) recalcular();
}

// Áreas em GeoJSON: redesenha as marcas depois do zoom (os ícones mudam de tamanho)
export function redesenharManobra() {
    if (!ativo || !resultado || !mapa.svg) return;
    limparCamada();
    desenhar(mapa.svg, resultado);
}

export function alternarFechamento(el) {
    if (fechados.has(el)) fechados.delete(el); else fechados.add(el);
    recalcular();
}

function limparCamada() {
    document.querySelectorAll('#camada-manobra, .manobra-no-icone').forEach(c => c.remove());
    document.querySelectorAll('.manobra-trecho').forEach(e => e.classList.remove('manobra-trecho'));
    document.querySelectorAll('.manobra-conjunto').forEach(e => e.classList.remove('manobra-conjunto'));
}

const numero = v => {
    const n = parseInt(String(v || '').replace(/\./g, '').replace(/\s/g, ''), 10);
    return Number.isFinite(n) ? n : null;
};

// Textos (nomes de quadras, conjuntos etc.) que ficam dentro de cada caixa de área
function textosDasCaixas(svg) {
    if (cacheTextosSvg === svg && cacheTextos) return cacheTextos;
    const textos = [];
    svg.querySelectorAll('text').forEach(t => {
        const c = caixaNaRaiz(svg, t);
        if (!c) return;
        const tspans = t.querySelectorAll('tspan');
        const linhas = (tspans.length ? Array.from(tspans).map(s => s.textContent) : [t.textContent])
            .map(s => s.replace(/\s+/g, ' ').trim()).filter(Boolean);
        if (linhas.length) textos.push({ cx: (c.minX + c.maxX) / 2, cy: (c.minY + c.maxY) / 2, linhas });
    });
    cacheTextos = textos;
    cacheTextosSvg = svg;
    return textos;
}

function localidadesDaCaixa(svg, caixa) {
    // Áreas em GeoJSON: o nome vem do atributo do conjunto
    if (caixa.dataset.localidade) return [caixa.dataset.localidade];
    const c = caixaNaRaiz(svg, caixa);
    if (!c) return [];
    return textosDasCaixas(svg)
        .filter(t => t.cx >= c.minX && t.cx <= c.maxX && t.cy >= c.minY && t.cy <= c.maxY)
        .flatMap(t => t.linhas);
}

function recalcular() {
    const rede = mapa.rede, svg = mapa.svg;
    limparCamada();
    if (!rede || !svg) { renderizarGaveta(); return; }
    // Remove fechados que não pertencem mais ao SVG exibido
    [...fechados].forEach(el => { if (!svg.contains(el)) fechados.delete(el); });

    if (!fechados.size) { resultado = null; renderizarGaveta(); return; }

    const alcancados = rede.jusante([...fechados]);
    const afetados = new Set([...alcancados].filter(el => !fechados.has(el)));

    const equipamentos = [], caixas = [], trechos = [];
    afetados.forEach(el => {
        if (ehInterativo(el)) equipamentos.push(el);
        else if (rede.ehCaixaDeArea(el)) caixas.push(el);
        else if (!el.closest('.interactive-element')) trechos.push(el);
    });

    // Equipamento que também recebe água de fora da área afetada: pode continuar abastecido
    const alternativas = new Map();
    equipamentos.forEach(el => {
        const outros = [...rede.fornecedores(el)].filter(f => !afetados.has(f) && !fechados.has(f) && ehInterativo(f));
        if (outros.length) alternativas.set(el, outros.map(rotuloElemento));
    });

    // Localidades (texto dentro das caixas de área)
    const localidades = [];
    caixas.forEach(cx => localidadesDaCaixa(svg, cx).forEach(l => { if (!localidades.includes(l)) localidades.push(l); }));
    if (caixas.some(cx => cx.dataset.localidade)) localidades.sort((x, y) => x.localeCompare(y, 'pt-BR', { numeric: true }));

    // Ligações: usa o cadastro do equipamento fechado; sem ele, soma os equipamentos logo a jusante
    let ligacoes = 0, ligacoesExatas = true;
    const raizes = [...fechados].filter(f => ![...fechados].some(o => o !== f && rede.jusante([o]).has(f)));
    raizes.forEach(f => {
        const n = numero(f.dataset.ligacoes);
        if (n !== null) { ligacoes += n; return; }
        ligacoesExatas = false;
        equipamentos.filter(e => rede.fornecedores(e).has(f)).forEach(e => { ligacoes += numero(e.dataset.ligacoes) || 0; });
    });

    // Áreas em GeoJSON: soma os imóveis cadastrados nos conjuntos afetados
    let rotuloLigacoes = 'ligações (cadastro)';
    const comImoveis = caixas.filter(cx => numero(cx.dataset.imoveis) !== null);
    if (comImoveis.length) {
        ligacoes = comImoveis.reduce((s, cx) => s + numero(cx.dataset.imoveis), 0);
        ligacoesExatas = true;
        rotuloLigacoes = 'imóveis nos conjuntos';
    }

    resultado = { fechados: [...fechados], equipamentos, caixas, trechos, localidades, alternativas, ligacoes, ligacoesExatas, rotuloLigacoes };
    desenhar(svg, resultado);
    renderizarGaveta();
}

function desenhar(svg, r) {
    const kpx = pixelsPorUnidadeMarcas(svg);
    const g = svgNovo('g', { id: 'camada-manobra', 'pointer-events': 'none' });
    // Áreas do GIS: a marca vai dentro do próprio ícone (que já tem tamanho fixo na tela),
    // então acompanha o ícone em qualquer zoom, sem depender de redesenho nem de CSS.
    // Medidas em unidades do ícone: o ícone tem 30 unidades.
    const noIcone = (el, fechado) => {
        const ic = el.querySelector && el.querySelector('.geo-icone');
        if (!ic) return false;
        const m = svgNovo('g', { class: 'manobra-no-icone', 'pointer-events': 'none' });
        const r = 19;
        m.appendChild(svgNovo('rect', { class: fechado ? 'mi-fechado' : 'mi-afetado', x: -r, y: -r, width: 2 * r, height: 2 * r, rx: 5,
            'stroke-width': fechado ? 3.5 : 3, ...(fechado ? {} : { 'stroke-dasharray': '7 4' }) }));
        if (fechado) {
            const d = 11;
            m.appendChild(svgNovo('path', { class: 'mi-x', d: `M${-d} ${-d}L${d} ${d}M${-d} ${d}L${d} ${-d}`, 'stroke-width': 4.5, 'stroke-linecap': 'round' }));
        }
        ic.appendChild(m);
        return true;
    };
    const caixa = (el, cls) => {
        const c = caixaNaRaiz(svg, el);
        if (!c) return null;
        const f = 3 / kpx;
        g.appendChild(svgNovo('rect', { class: cls, x: c.minX - f, y: c.minY - f, width: c.maxX - c.minX + 2 * f, height: c.maxY - c.minY + 2 * f, rx: 2 / kpx }));
        return c;
    };
    r.caixas.forEach(el => { if (el.dataset.localidade) el.classList.add('manobra-conjunto'); else caixa(el, 'manobra-afetado'); });
    r.equipamentos.forEach(el => { if (!noIcone(el, false)) caixa(el, 'manobra-afetado'); });
    r.trechos.forEach(el => el.classList.add('manobra-trecho'));
    r.fechados.forEach(el => {
        if (noIcone(el, true)) return;
        const c = caixa(el, 'manobra-fechado');
        if (!c) return;
        const cx = (c.minX + c.maxX) / 2, cy = (c.minY + c.maxY) / 2, d = Math.max(8 / kpx, Math.min(c.maxX - c.minX, c.maxY - c.minY) * 0.35);
        g.appendChild(svgNovo('line', { class: 'manobra-x', x1: cx - d, y1: cy - d, x2: cx + d, y2: cy + d }));
        g.appendChild(svgNovo('line', { class: 'manobra-x', x1: cx - d, y1: cy + d, x2: cx + d, y2: cy - d }));
    });
    const alertas = svg.querySelector('#camada-alertas');
    if (alertas) svg.insertBefore(g, alertas); else svg.appendChild(g);
}

function tipoEquip(el) {
    return obterDadosElemento(el).equip || 'Equipamento';
}

const svgGeo = () => !!(mapa.svg && mapa.svg.getAttribute('data-rede') === 'geometria');

function renderizarGaveta() {
    if (!ativo) return;
    const corpo = document.getElementById('gaveta-corpo');
    const area = mapa.area ? mapa.area.nome : '';
    if (!resultado) {
        definirSubtitulo(area ? `Área: ${area}` : '');
        corpo.innerHTML = `
            <p>Toque ou clique nos <strong>registros, VRPs, macros, reservatórios ou boosters</strong> do fluxograma para simular o fechamento. Toque de novo para reabrir.</p>
            <p>O sistema segue as ligações do fluxograma (<code>data-conexoes</code>) e mostra:</p>
            <ul>
                <li>em <strong style="color: var(--cor-fechado)">vermelho com X</strong>, o que foi fechado;</li>
                <li>em <strong style="color: var(--cor-manobra)">laranja</strong>, os trechos, equipamentos e áreas que ficam sem abastecimento;</li>
                <li>a lista de localidades e o texto para comunicar à população.</li>
            </ul>
            ${svgGeo() ? '<p class="nota-metodo"><strong>Área gerada do GIS (GeoJSON):</strong> aqui a simulação usa a própria geometria da rede. Fica sem água tudo o que perde ligação com o reservatório; trechos em malha (alimentados pelos dois lados) continuam abastecidos.</p>' : ''}
            <p class="nota-metodo">Quando as válvulas de manobra forem desenhadas no SVG (com <code>class="interactive-element"</code>, <code>data-equipamento="Válvula"</code> e <code>data-conexoes</code>), elas passam a funcionar aqui automaticamente.</p>`;
        return;
    }
    const r = resultado;
    definirSubtitulo(`Área: ${area} · ${r.fechados.length} fechado(s)`);
    const alternativas = r.equipamentos.filter(e => r.alternativas.has(e)).length;
    corpo.innerHTML = `
        <div class="resumo-manobra">
            <div><strong>${r.equipamentos.length}</strong><span>equipamentos afetados</span></div>
            <div><strong>${r.localidades.length}</strong><span>localidades</span></div>
            <div><strong>${r.ligacoes ? (r.ligacoesExatas ? '' : '≈ ') + fmtNum(r.ligacoes, 0) : '—'}</strong><span>${r.rotuloLigacoes}</span></div>
        </div>
        <h3>Fechados</h3>
        <ul class="lista-manobra">${r.fechados.map((el, i) => `
            <li><span><span class="etiqueta-fechado">FECHADO</span> ${escaparHtml(rotuloElemento(el))}<br><span class="sub">${escaparHtml(tipoEquip(el))}${el.dataset.ligacoes ? ' · ' + escaparHtml(el.dataset.ligacoes) + ' ligações' : ''}</span></span>
            <button class="botao" data-reabrir="${i}">Reabrir</button></li>`).join('')}</ul>

        <h3>Localidades sem abastecimento</h3>
        ${r.localidades.length ? `<ul class="lista-manobra">${r.localidades.map(l => `<li>${escaparHtml(l)}</li>`).join('')}</ul>` : '<p class="vazio">Nenhuma caixa de área ligada aos equipamentos fechados.</p>'}

        <h3>Equipamentos afetados</h3>
        ${r.equipamentos.length ? `<ul class="lista-manobra">${r.equipamentos.map(el => {
            const alt = r.alternativas.get(el);
            return `<li class="${alt ? 'alternativa' : ''}"><span>${escaparHtml(rotuloElemento(el))}<br><span class="sub">${escaparHtml(tipoEquip(el))}${el.dataset.ligacoes && !/^-+$/.test(el.dataset.ligacoes) ? ' · ' + escaparHtml(el.dataset.ligacoes) + ' ligações' : ''}${alt ? `<br>⚠️ Também recebe de ${escaparHtml(alt.join(', '))}: verificar se continua abastecido` : ''}</span></span></li>`;
        }).join('')}</ul>` : '<p class="vazio">Nenhum equipamento a jusante.</p>'}
        ${alternativas ? `<p class="nota-metodo">${alternativas} equipamento(s) têm outra alimentação no fluxograma e podem não ser afetados.</p>` : ''}

        <h3>Texto para comunicado</h3>
        <textarea id="texto-comunicado" aria-label="Texto para comunicado">${escaparHtml(textoComunicado(r, area))}</textarea>
        <div class="botoes">
            <button class="botao primario" id="mn-copiar">📋 Copiar texto</button>
            <button class="botao" id="mn-csv">⬇️ Lista (CSV)</button>
            <button class="botao" id="mn-imprimir">🖨️ Imprimir / PDF</button>
            <button class="botao perigo" id="mn-limpar">Limpar simulação</button>
        </div>`;

    corpo.querySelectorAll('[data-reabrir]').forEach(b => b.addEventListener('click', () => {
        fechados.delete(r.fechados[+b.dataset.reabrir]);
        recalcular();
    }));
    corpo.querySelector('#mn-copiar').addEventListener('click', async (e) => {
        const txt = corpo.querySelector('#texto-comunicado').value;
        try { await navigator.clipboard.writeText(txt); e.target.textContent = '✅ Copiado'; }
        catch (err) { corpo.querySelector('#texto-comunicado').select(); document.execCommand('copy'); e.target.textContent = '✅ Copiado'; }
        setTimeout(() => { e.target.textContent = '📋 Copiar texto'; }, 1800);
    });
    corpo.querySelector('#mn-csv').addEventListener('click', () => exportarCsv(r, area));
    corpo.querySelector('#mn-imprimir').addEventListener('click', () => window.print());
    corpo.querySelector('#mn-limpar').addEventListener('click', () => { fechados.clear(); recalcular(); });
}

function textoComunicado(r, area) {
    const fech = r.fechados.map(rotuloElemento).join(', ');
    const locais = r.localidades.length ? r.localidades.map(l => `- ${l}`).join('\n') : '- (verificar no fluxograma)';
    return `COMUNICADO – PARADA PROGRAMADA NO ABASTECIMENTO
Região: ${area}
Data/horário: [preencher]

Para a realização de serviços na rede de distribuição de água, será necessário o fechamento de: ${fech}.

Durante o período, poderão ficar sem abastecimento as seguintes localidades:
${locais}
${r.ligacoes ? `\nEstimativa: ${r.ligacoesExatas ? '' : 'cerca de '}${fmtNum(r.ligacoes, 0)} ${r.rotuloLigacoes === 'ligações (cadastro)' ? 'ligações atendidas' : r.rotuloLigacoes}.\n` : ''}
O abastecimento será normalizado gradualmente após a conclusão dos serviços. Recomenda-se o uso consciente da água armazenada.`;
}

function exportarCsv(r, area) {
    const linhas = [linhaCsv(['Área', 'Situação', 'Item', 'Tipo', 'Ligações', 'Observação'])];
    r.fechados.forEach(el => linhas.push(linhaCsv([area, 'Fechado', rotuloElemento(el), tipoEquip(el), el.dataset.ligacoes || '', ''])));
    r.equipamentos.forEach(el => linhas.push(linhaCsv([area, 'Sem abastecimento', rotuloElemento(el), tipoEquip(el), el.dataset.ligacoes || '',
        r.alternativas.has(el) ? 'Também recebe de ' + r.alternativas.get(el).join(', ') : ''])));
    r.localidades.forEach(l => linhas.push(linhaCsv([area, 'Sem abastecimento', l, 'Localidade', '', ''])));
    baixarArquivo(`manobra_${nomeArquivo(area)}_${nomeArquivo(fmtDataHoraCompleta(new Date()))}.csv`, linhas.join('\n') + '\n');
}
