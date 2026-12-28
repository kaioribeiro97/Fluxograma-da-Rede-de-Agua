// =========================================================================
// APLICAÇÃO: liga os módulos, rotas (#/area/<id>/<código>), busca, tema e impressão
// =========================================================================
import { AREAS } from './config.js';
import { legendaDaArea, detalharMapaFundo } from './geojson.js';
import { carregarDados, situacaoArquivo } from './dados.js';
import { obterDadosElemento } from './rede.js';
import {
    mapa, iniciarInteracoes, carregarArea, centralizarElemento, zoomIn, zoomOut, resetZoom,
    alternarMinimapa, atualizarMinimapa, aoTransformar, areaVisivel, pixelsPorMetro,
} from './mapa.js';
import { iniciarPainel, abrirPainel, closePanel, redesenharGraficos, elementoNoPainel, atualizarDadosDoPainel } from './painel.js';
import { aplicarStatusNoMapa, redesenharMarcas, destacarConexoesEmCadeia, removerDestaques, mostrarTooltip, ocultarTooltip } from './status.js';
import { configurarAnalises, abrirAnalises, fecharAnalises, atualizarAnalisesSeAbertas } from './analises.js';
import { configurarManobra, ativarManobra, desativarManobra, manobraAtiva, alternarFechamento, reiniciarManobra, resultadoManobra, redesenharManobra } from './manobra.js';
import { configurarInicio, mostrarInicio, ocultarInicio } from './inicio.js';
import { donoDaGaveta } from './gaveta.js';
import { limparStr, fmtDataHora, fmtDataHoraCompleta } from './util.js';

const areaSelect = document.getElementById('area-select');
const searchInput = document.getElementById('search-input');
const btnAnalises = document.getElementById('btn-analises');
const btnManobra = document.getElementById('btn-manobra');
const btnMinimapa = document.getElementById('btn-minimapa');
const btnMapaFundo = document.getElementById('btn-mapa-fundo');

// -------------------------------------------------------------------------
// ROTAS: #/  (início) · #/area/<id> · #/area/<id>/<código do equipamento>
// -------------------------------------------------------------------------
function lerRota() {
    const partes = decodeURIComponent(location.hash.replace(/^#\/?/, '')).split('/').filter(Boolean);
    if (partes[0] === 'area' && AREAS.some(a => a.id === partes[1])) return { area: partes[1], codigo: partes.slice(2).join('/') || '' };
    return { area: null };
}

function definirRota(area, codigo, substituir = true) {
    const hash = area ? `#/area/${area}${codigo ? '/' + encodeURIComponent(codigo) : ''}` : '#/';
    if (location.hash === hash) return;
    if (substituir) history.replaceState(null, '', hash); else location.hash = hash;
}

async function aplicarRota() {
    const rota = lerRota();
    if (!rota.area) {
        fecharPainel(false);
        fecharAnalises();
        desativarManobra();
        mostrarInicio();
        return;
    }
    ocultarInicio();
    await abrirArea(rota.area);
    if (rota.codigo) {
        const el = encontrarElemento(rota.codigo);
        if (el) focarElemento(el);
    }
}

export function irPara(areaId, codigo = '') {
    definirRota(areaId, codigo, false);
}

async function abrirArea(id) {
    const area = AREAS.find(a => a.id === id);
    if (!area) return;
    areaSelect.value = id;
    document.title = `${area.nome} – Fluxograma da Rede de Água`;
    if (mapa.area && mapa.area.id === id && mapa.svg) { atualizarMinimapa(); return; }

    fecharPainel(false);
    searchInput.value = '';
    searchInput.classList.remove('not-found');
    const svg = await carregarArea(area);
    if (!svg) return;
    document.body.classList.toggle('area-geo', !!area.geojson);
    document.getElementById('legenda-geo').innerHTML = area.geojson ? legendaDaArea(area.id) : '';
    atualizarDatalistBusca();
    reiniciarManobra();
    aplicarStatusSeProntos();
    atualizarAnalisesSeAbertas();
}

function aplicarStatusSeProntos() {
    carregarDados().then(() => { if (mapa.svg) aplicarStatusNoMapa(); }).catch(() => {});
}

// -------------------------------------------------------------------------
// CLIQUE NOS EQUIPAMENTOS
// -------------------------------------------------------------------------
function aoClicarElemento(el) {
    ocultarTooltip();
    if (manobraAtiva()) { alternarFechamento(el); return; }
    removerDestaques();
    destacarConexoesEmCadeia(el);
    abrirPainel(el);
    const info = obterDadosElemento(el);
    if (mapa.area) definirRota(mapa.area.id, info.vrp || info.macro || info.id);
}

function fecharPainel(atualizarRota = true) {
    closePanel();
    removerDestaques();
    if (atualizarRota && mapa.area && !document.body.classList.contains('na-inicio')) definirRota(mapa.area.id, '');
}

function focarElemento(el) {
    centralizarElemento(el);
    aoClicarElemento(el);
    el.classList.add('search-highlight-target');
}

function encontrarElemento(termo) {
    if (!mapa.svg || !termo || !termo.trim()) return null;
    const busca = limparStr(termo);
    let exato = null, parcial = null;
    // Correspondência exata tem prioridade; só se não houver, usa a primeira parcial
    for (const el of mapa.svg.querySelectorAll('.interactive-element')) {
        const info = obterDadosElemento(el);
        const campos = [info.id, info.nome, info.vrp, info.macro, ...info.id.split('/')].map(limparStr).filter(Boolean);
        if (campos.some(c => c === busca)) { exato = el; break; }
        if (!parcial && campos.some(c => c.includes(busca))) parcial = el;
    }
    return exato || parcial;
}

// -------------------------------------------------------------------------
// BUSCA
// -------------------------------------------------------------------------
function atualizarDatalistBusca() {
    const datalist = document.getElementById('equipamentos-list');
    datalist.innerHTML = '';
    const itens = new Set();
    mapa.svg.querySelectorAll('.interactive-element').forEach(el => {
        const info = obterDadosElemento(el);
        [info.vrp, info.macro, info.id, info.nome].forEach(v => { if (v) itens.add(v); });
    });
    Array.from(itens).sort().forEach(item => {
        const opt = document.createElement('option');
        opt.value = item;
        datalist.appendChild(opt);
    });
}

function executarBusca(termo) {
    removerDestaques();
    searchInput.classList.remove('not-found');
    if (!termo || !termo.trim()) return;
    const alvo = encontrarElemento(termo);
    if (alvo) {
        if (manobraAtiva()) { centralizarElemento(alvo); alvo.classList.add('search-highlight-target'); }
        else focarElemento(alvo);
    } else {
        searchInput.classList.add('not-found');
        setTimeout(() => searchInput.classList.remove('not-found'), 1800);
    }
}

// -------------------------------------------------------------------------
// DATA DA ÚLTIMA ATUALIZAÇÃO (topo da tela)
// -------------------------------------------------------------------------
function atualizarStatusDados(erro) {
    const box = document.getElementById('status-dados');
    const titulo = box.querySelector('.titulo'), detalhe = box.querySelector('.detalhe');
    box.classList.remove('ok', 'atrasado', 'erro');
    const s = situacaoArquivo();
    if (!s) {
        box.classList.add('erro');
        titulo.textContent = erro ? 'Dados indisponíveis' : 'Carregando dados…';
        detalhe.textContent = erro ? 'Arquivo de monitoramento não encontrado' : '';
        box.title = erro ? String(erro.message || erro) : '';
        return;
    }
    box.classList.add(s.atrasado ? 'atrasado' : 'ok');
    titulo.textContent = `Dados até ${fmtDataHora(s.fim)}`;
    detalhe.textContent = `Atualizado em ${fmtDataHoraCompleta(s.geradoEm)}${s.atrasado ? ' · desatualizado' : ''}`;
    box.title = `Última leitura: ${fmtDataHoraCompleta(s.fim)}\nArquivo gerado em: ${fmtDataHoraCompleta(s.geradoEm)}` +
        (s.atrasado ? '\nAtenção: a atualização diária parece não ter rodado.' : '');
}

document.addEventListener('dados-atualizados', () => {
    atualizarStatusDados();
    if (mapa.svg) aplicarStatusNoMapa();
    const el = elementoNoPainel();
    if (el) atualizarDadosDoPainel(el);
});

// -------------------------------------------------------------------------
// TEMA, IMPRESSÃO, MINIMAPA
// -------------------------------------------------------------------------
function aplicarTema(tema) {
    document.documentElement.dataset.tema = tema;
    document.getElementById('icone-tema').textContent = tema === 'escuro' ? '☀️' : '🌙';
    document.querySelector('meta[name="theme-color"]').content = tema === 'escuro' ? '#15181c' : '#0056b3';
    try { localStorage.setItem('tema', tema); } catch (e) { /* ignora */ }
    redesenharGraficos();
}

function prepararImpressao() {
    const s = situacaoArquivo();
    document.getElementById('impressao-titulo').textContent = `Fluxograma – ${mapa.area ? mapa.area.nome : ''}`;
    document.getElementById('impressao-dados').textContent =
        `Impresso em ${fmtDataHoraCompleta(new Date())}` + (s ? ` · Dados até ${fmtDataHoraCompleta(s.fim)}` : '');
    const r = resultadoManobra();
    document.getElementById('impressao-manobra').textContent = r ? `🟧 Simulação: ${r.fechados.length} fechado(s), ${r.equipamentos.length} equipamentos e ${r.localidades.length} localidades afetadas` : '';
}

function alternarMapaFundo(mostrar) {
    btnMapaFundo.setAttribute('aria-pressed', mostrar ? 'true' : 'false');
    document.body.classList.toggle('sem-mapa-fundo', !mostrar);
    try { localStorage.setItem('mapaFundo', mostrar ? '1' : '0'); } catch (e) { /* ignora */ }
    if (mostrar && mapa.svg) detalharMapaFundo(mapa.svg, pixelsPorMetro(), areaVisivel());
}

function alternarMinimapaPref(mostrar) {
    btnMinimapa.setAttribute('aria-pressed', mostrar ? 'true' : 'false');
    alternarMinimapa(mostrar);
    try { localStorage.setItem('minimapa', mostrar ? '1' : '0'); } catch (e) { /* ignora */ }
}

// -------------------------------------------------------------------------
// INICIALIZAÇÃO
// -------------------------------------------------------------------------
function iniciar() {
    AREAS.forEach(a => {
        const o = document.createElement('option');
        o.value = a.id; o.textContent = a.nome;
        areaSelect.appendChild(o);
    });
    areaSelect.addEventListener('change', () => irPara(areaSelect.value));

    iniciarInteracoes({
        aoClicar: aoClicarElemento,
        aoPassar: (el, e, soMover) => mostrarTooltip(el, e, soMover),
        aoSair: ocultarTooltip,
    });
    iniciarPainel();
    document.addEventListener('fechar-painel', () => fecharPainel());

    configurarAnalises({
        aoEscolherEquipamento: (areaId, codigo) => {
            if (window.matchMedia('(max-width: 760px)').matches) fecharAnalises();
            irPara(areaId, codigo);
        },
        aoAbrirFechar: aberto => btnAnalises.setAttribute('aria-pressed', aberto ? 'true' : 'false'),
    });
    configurarManobra({
        aoAbrirFechar: aberto => {
            btnManobra.setAttribute('aria-pressed', aberto ? 'true' : 'false');
            if (aberto) fecharPainel();
        },
    });
    configurarInicio({ aoEscolherArea: id => irPara(id) });

    btnAnalises.addEventListener('click', () => (donoDaGaveta() === 'analises' ? fecharAnalises() : abrirAnalises()));
    btnManobra.addEventListener('click', () => (manobraAtiva() ? desativarManobra() : ativarManobra()));
    document.getElementById('btn-inicio').addEventListener('click', () => irPara(null));
    document.getElementById('btn-tema').addEventListener('click', () => aplicarTema(document.documentElement.dataset.tema === 'escuro' ? 'claro' : 'escuro'));
    document.getElementById('btn-imprimir').addEventListener('click', () => window.print());
    btnMinimapa.addEventListener('click', () => alternarMinimapaPref(btnMinimapa.getAttribute('aria-pressed') !== 'true'));
    btnMapaFundo.addEventListener('click', () => alternarMapaFundo(btnMapaFundo.getAttribute('aria-pressed') !== 'true'));
    window.addEventListener('beforeprint', prepararImpressao);

    // Áreas em GeoJSON: os ícones mudam de tamanho com o zoom; quando o zoom para,
    // as marcas (status, alarme, rota, manobra) são redesenhadas no tamanho novo
    let esperaZoom = null;
    aoTransformar(() => {
        if (!mapa.svg || mapa.svg.getAttribute('data-topologia') !== 'geo') return;
        clearTimeout(esperaZoom);
        esperaZoom = setTimeout(() => {
            redesenharMarcas(); redesenharManobra();
            if (!document.body.classList.contains('sem-mapa-fundo')) detalharMapaFundo(mapa.svg, pixelsPorMetro(), areaVisivel());
        }, 250);
    });

    document.getElementById('btn-zoom-mais').addEventListener('click', zoomIn);
    document.getElementById('btn-zoom-menos').addEventListener('click', zoomOut);
    document.getElementById('btn-zoom-reset').addEventListener('click', resetZoom);

    document.getElementById('btn-legenda').addEventListener('click', () => {
        document.getElementById('legenda-popover').style.display = 'block';
        document.getElementById('btn-legenda').style.display = 'none';
    });
    document.getElementById('btn-fechar-legenda').addEventListener('click', () => {
        document.getElementById('legenda-popover').style.display = 'none';
        document.getElementById('btn-legenda').style.display = 'flex';
    });

    searchInput.addEventListener('keydown', e => { if (e.key === 'Enter') { e.preventDefault(); executarBusca(searchInput.value); } });
    searchInput.addEventListener('input', () => {
        searchInput.classList.remove('not-found');
        const valor = searchInput.value.trim();
        const opcoes = Array.from(document.getElementById('equipamentos-list').options).map(o => o.value);
        if (valor && opcoes.includes(valor)) executarBusca(valor);
    });

    // Acessibilidade básica: rótulos dos botões só com ícone
    document.querySelectorAll('button[title]').forEach(b => { if (!b.hasAttribute('aria-label')) b.setAttribute('aria-label', b.getAttribute('title')); });
    searchInput.setAttribute('aria-label', 'Buscar VRP ou Macro');

    aplicarTema(document.documentElement.dataset.tema || 'claro');
    let prefMini = null;
    try { prefMini = localStorage.getItem('minimapa'); } catch (e) { /* ignora */ }
    alternarMinimapaPref(prefMini !== null ? prefMini === '1' : !window.matchMedia('(max-width: 760px)').matches);
    let prefFundo = null;
    try { prefFundo = localStorage.getItem('mapaFundo'); } catch (e) { /* ignora */ }
    alternarMapaFundo(prefFundo !== '0');

    carregarDados().then(() => atualizarStatusDados()).catch(err => { console.error('Erro ao carregar dados:', err); atualizarStatusDados(err); });
    // Atualiza sozinho de tempos em tempos (útil em telas de monitoramento que ficam abertas)
    setInterval(() => carregarDados(true).catch(() => {}), 15 * 60 * 1000);

    window.addEventListener('hashchange', aplicarRota);
    aplicarRota();
}

iniciar();
