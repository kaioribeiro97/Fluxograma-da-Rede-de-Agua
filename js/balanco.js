// =========================================================================
// BALANÇO HÍDRICO SIMPLES POR SETOR
// Setor de uma macro = tudo o que fica a jusante dela até as próximas macros.
// Balanço = vazão da macro de entrada − soma das vazões das macros de saída
// (o que é consumido ou perdido dentro do setor).
// =========================================================================
import { obterSerie } from './dados.js';
import { codigoMacro, estaDesativado } from './rede.js';
import { chave } from './util.js';

export function calcularBalanco(rede, macroEl) {
    const cod = codigoMacro(macroEl);
    if (!cod) return null;
    // Área do GIS sem conexões informadas: não há como saber o setor da macro
    const svg = macroEl.ownerSVGElement;
    if (svg && svg.getAttribute('data-topologia') === 'geo' && svg.getAttribute('data-rede') !== 'geometria'
        && !(rede.saidas.get(macroEl) || []).length) return null;
    const kCod = chave(cod);
    const serieEntrada = obterSerie(cod);
    const entrada = serieEntrada && serieEntrada.v ? serieEntrada.v : null;

    const alcancados = rede.jusante([macroEl], {
        parar: el => { const c = codigoMacro(el); return !!c && chave(c) !== kCod; },
    });

    const saidasPorCodigo = new Map();
    alcancados.forEach(el => {
        const c = codigoMacro(el);
        if (!c || chave(c) === kCod || saidasPorCodigo.has(chave(c))) return;
        const s = obterSerie(c);
        saidasPorCodigo.set(chave(c), { codigo: c, el, valores: s && s.v ? s.v : null, desativada: estaDesativado(el) });
    });
    const saidas = Array.from(saidasPorCodigo.values());
    const semDados = saidas.filter(s => !s.valores && !s.desativada).map(s => s.codigo);
    const comDados = saidas.filter(s => s.valores);

    let diferenca = null, mediaEntrada = null, mediaSaidas = null, mediaDiferenca = null, horas = 0;
    if (entrada) {
        diferenca = entrada.map((v, i) => {
            if (v === null || v === undefined) return null;
            let soma = 0;
            for (const s of comDados) {
                const x = s.valores[i];
                if (x === null || x === undefined) return null;
                soma += x;
            }
            return v - soma;
        });
        let se = 0, ss = 0, sd = 0;
        diferenca.forEach((d, i) => {
            if (d === null) return;
            horas++; se += entrada[i]; sd += d; ss += entrada[i] - d;
        });
        if (horas) { mediaEntrada = se / horas; mediaSaidas = ss / horas; mediaDiferenca = sd / horas; }
    }

    return {
        codigo: cod, entrada, saidas, semDados, diferenca, horas,
        mediaEntrada, mediaSaidas, mediaDiferenca,
        percentual: mediaEntrada > 0 ? mediaDiferenca / mediaEntrada : null,
        final: saidas.length === 0,
        completo: !!entrada && semDados.length === 0,
    };
}
