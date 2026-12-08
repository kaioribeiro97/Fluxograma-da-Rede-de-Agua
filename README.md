# Fluxograma da Rede de Água

Fluxogramas interativos das redes de água das regiões administrativas do DF, com macros, VRPs,
reservatórios e boosters, dados de telemetria dos últimos 7 dias, Fator de Pesquisa, balanço
hídrico por setor e simulação de manobras.

## Estrutura

```
index.html            estrutura da página (sem CSS nem JS embutidos)
css/estilos.css       estilos, incluindo tema escuro, celular e impressão
js/
  config.js           ÁREAS DISPONÍVEIS e parâmetros (limiar do FP, horas sem dados etc.)
  app.js              liga tudo: rotas, busca, tema, impressão, data dos dados
  mapa.js             carregamento do SVG, zoom/arraste e minimapa
  rede.js             leitura dos equipamentos e das ligações (data-conexoes)
  dados.js            leitura do monitoramento.json, telemetria e Fator de Pesquisa
  painel.js           painel do equipamento, gráficos e modais
  status.js           sem dados recentes, alarmes do FP, rota e tooltip
  balanco.js          balanço hídrico do setor de uma macro
  analises.js         ranking do FP e tabela de balanço
  manobra.js          simulação de manobra
  inicio.js           tela inicial com o mapa do DF
data/mapa-df.json     limites das RAs (fonte: caefleury/geodata-distrito-federal-brasil, BSD-2-Clause)
*.svg                 fluxogramas (Inkscape) e legenda
```

## Dados de monitoramento

O script `atualizacao_Python.py` **não fica no GitHub**, porque tem os dados de acesso ao banco
(está no `.gitignore`). Ele:

1. lê pressões e vazões dos últimos 7 dias no banco;
2. gera um único arquivo `monitoramento.json`, compacto (~0,5 MB comprimido);
3. publica esse arquivo no ramo **`dados`** do GitHub, **sobrescrevendo** a versão anterior.
   O ramo tem sempre um único commit, então o repositório não cresce a cada atualização.

O site lê primeiro `data/monitoramento.json` (cópia local, útil para testar com o Live Server) e,
se não existir, a versão publicada no ramo `dados`.

Comandos úteis:

```bash
python atualizacao_Python.py                  # busca no banco e publica (uso diário)
python atualizacao_Python.py --sem-publicar   # só gera data/monitoramento.json para teste
```

## Como cadastrar no SVG

Cada equipamento clicável é um `<g class="interactive-element">` com atributos `data-*`:

| Atributo | Uso |
|---|---|
| `data-nomenclatura` | código do equipamento (é o que liga à telemetria, ex.: `VRP.PRN.004`, `VZ1.AAT.PRN.070`) |
| `data-nomenclatura-vrp` / `data-nomenclatura-macro` | quando o mesmo símbolo tem VRP e macro |
| `data-id` | identificador usado nas ligações |
| `data-conexoes` | ids dos elementos **a jusante**, separados por vírgula (rota, balanço e manobra usam isso) |
| `data-equipamento`, `data-nome`, `data-status`, `data-diametro`, `data-ligacoes`, `data-imagem` … | informações do painel |

Caixas de área atendida são `rect` com `data-id` (os textos dentro delas viram a lista de
localidades da simulação de manobra).

**Válvulas de manobra:** use `data-equipamento="Válvula"` e, se quiser, `data-tipo`, `data-estado`,
`data-voltas`, `data-localizacao` e `data-ultima-manobra`; com `data-conexoes` preenchido elas já
funcionam na simulação.

## Nova área

1. Salve o SVG na raiz do projeto.
2. Acrescente uma linha em `AREAS`, no `js/config.js` (o campo `ra` é o nome da RA no mapa inicial).
