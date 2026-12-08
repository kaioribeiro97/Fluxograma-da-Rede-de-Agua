// Gaveta lateral esquerda compartilhada por "Análises" e "Simulação de manobra"
const gaveta = document.getElementById('gaveta');
const titulo = document.getElementById('gaveta-titulo');
const subtitulo = document.getElementById('gaveta-subtitulo');
const abas = document.getElementById('gaveta-abas');
const corpo = document.getElementById('gaveta-corpo');

let dono = null;
let aoFecharAtual = null;

export function abrirGaveta(novoDono, { titulo: t, subtitulo: s = '', abas: listaAbas = [], aoFechar } = {}) {
    if (dono && dono !== novoDono && aoFecharAtual) aoFecharAtual();
    dono = novoDono;
    aoFecharAtual = aoFechar || null;
    titulo.textContent = t;
    subtitulo.textContent = s;
    abas.innerHTML = '';
    abas.style.display = listaAbas.length ? 'flex' : 'none';
    listaAbas.forEach(({ id, rotulo, ativa, aoClicar }) => {
        const b = document.createElement('button');
        b.className = 'aba'; b.type = 'button'; b.role = 'tab'; b.dataset.aba = id;
        b.textContent = rotulo;
        b.setAttribute('aria-selected', ativa ? 'true' : 'false');
        b.addEventListener('click', () => {
            abas.querySelectorAll('.aba').forEach(x => x.setAttribute('aria-selected', x === b ? 'true' : 'false'));
            aoClicar();
        });
        abas.appendChild(b);
    });
    gaveta.classList.add('active');
    gaveta.setAttribute('aria-hidden', 'false');
    return corpo;
}

export function definirSubtitulo(s) { subtitulo.textContent = s; }
export const donoDaGaveta = () => dono;
export const corpoDaGaveta = () => corpo;

export function fecharGaveta(deQuem) {
    if (deQuem && deQuem !== dono) return;
    const cb = aoFecharAtual;
    dono = null; aoFecharAtual = null;
    gaveta.classList.remove('active');
    gaveta.setAttribute('aria-hidden', 'true');
    if (cb) cb();
}

document.getElementById('btn-fechar-gaveta').addEventListener('click', () => fecharGaveta());
