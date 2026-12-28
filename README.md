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
  rede.js             leitura dos equipamentos e das ligações (data-conexoes); RedeGeo para áreas GeoJSON
  geojson.js          monta o desenho de uma área a partir das camadas exportadas do GIS
  dados.js            leitura do monitoramento.json, telemetria e Fator de Pesquisa
  painel.js           painel do equipamento, gráficos e modais
  status.js           sem dados recentes, alarmes do FP, rota e tooltip
  balanco.js          balanço hídrico do setor de uma macro
  analises.js         ranking do FP e tabela de balanço
  manobra.js          simulação de manobra
  inicio.js           tela inicial com o mapa do DF
geo/<área>/*.geojson  camadas do GIS (rede, conjuntos, componentes) das áreas em GeoJSON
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

## Áreas a partir do GIS (GeoJSON) — em teste

Em vez de desenhar o SVG, a área pode ser montada direto das camadas exportadas do GIS
(exemplo: **Vale do Amanhecer 2.0**, em `geo/vale-do-amanhecer/`). O site gera o desenho no
navegador, e o painel, a telemetria, o FP, o balanço, a manobra, a impressão e o minimapa
funcionam do mesmo jeito.

Exporte em **GeoJSON, WGS84 (EPSG:4326)**, uma camada por arquivo:

| Arquivo | Geometria | Campos usados |
|---|---|---|
| `rede.geojson` | linhas | `diameter`/`diametro`, `material`, `tiposistema` (`P` = adutora, `D` = distribuição), `codunidade` |
| `conjuntos.geojson` | polígonos | nome do conjunto (`Conjunto`) e, se houver, nº de imóveis (`COUNT_cod_cter_t` ou `imoveis`) |
| `componentes.geojson` | pontos | mesmos nomes dos atributos do SVG, sem o `data-` |

Campos da camada de componentes (um ponto por macro, VRP, reservatório, válvula…):

- `nomenclatura`: código igual ao do banco (ex.: `VRP.VAM.016`, `VZ1.RAP.VAM.001`). É ele que liga o ponto à telemetria.
- `equipamento`: `Reservatório`, `Macro`, `VRP`, `VRP/Macro`, `Válvula`, `Booster`… (define o símbolo).
- `fonte`: `sim` nos pontos de onde a água entra (reservatório, chegada de adutora). Reservatórios já contam como fonte.
- opcionais: `nome`, `status`, `diametro`, `ligacoes`, `imagem`, `tipo`, `estado`, `voltas`,
  `localizacao`, `ultima_manobra`, `pressao_montante`, `volume_total`, `observacao`…
  (`_` vira `-`: `pressao_montante` equivale a `data-pressao-montante`).

**Tipos e ícones dos componentes:** se a camada vier direto do Utility Network, sem o campo
`equipamento`, o tipo sai de `ASSETGROUP`/`ASSETTYPE` pela tabela `COMPONENTES_GEO.tipos` do
`js/config.js`. O código vem do campo `codigo`, e o estado das válvulas vem de `presentstatus` (0 = fechada).
Nos outros componentes, um texto em `presentstatus` (ex.: `OPERANDO`, `DESATIVADO`) aparece como selo de situação no painel.
Os ícones são os SVGs da pasta `geo/Componentes/`, com o nome indicado na tabela. Para um tipo novo,
salve o ícone na pasta e acrescente uma linha na tabela. Válvulas fechadas no cadastro já entram
fechadas na simulação de manobra. Os ícones e as linhas da rede têm tamanho fixo na tela
(`tamanhoPx` em `COMPONENTES_GEO`), e a legenda aparece no botão "Ver Legenda".

**Ligações:** por padrão valem só as ligações informadas no campo `Conexões` (ou `conexoes`) de cada
componente, com os itens a jusante separados por vírgula. Cada item pode ser:
o **código** de outro componente (ex.: `VMA-1396977`), a **Setorização** dos conjuntos (ex.: `1`, que liga
todos os polígonos com `Setorização` = 1) ou o **OBJECTID** de outro componente (ex.: `94`). Se o número
existir como setor e como OBJECTID, vale o setor; para escolher, use `S1` (setor) ou `ID1` (OBJECTID).
Ao clicar no componente, os itens ligados piscam em cadeia, e a simulação de manobra segue as mesmas ligações. Sem esse campo, o
componente fica sem ligações: a rota, o balanço e a manobra não o seguem. Para a área calcular as
ligações pela geometria da rede, acrescente `conexoes: 'geometria'` no `geojson` da área. Aí o ponto é
encaixado no trecho mais próximo (até 10 m), trechos que dividem um vértice ficam ligados, e uma ponta
a menos de 0,5 m de outro trecho também conta como ligada.
Na manobra, fica sem água tudo o que perde o caminho até uma fonte. Trechos em malha, alimentados
pelos dois lados, continuam abastecidos. Um conjunto é considerado afetado quando algum trecho de
distribuição a até 8 m dele fica sem água.

Antes de subir os arquivos, **apague os campos com dados pessoais** (`creator`, `updatedby` etc.),
porque o repositório é público.

Para incluir a área, acrescente em `AREAS` (`js/config.js`):

```js
{ id: 'minha-area', nome: 'Minha Área', ra: 'planaltina', ponto: [-47.65, -15.68],
  geojson: { rede: 'geo/minha-area/rede.geojson', conjuntos: 'geo/minha-area/conjuntos.geojson',
             componentes: 'geo/minha-area/componentes.geojson',
             campos: { conjunto: 'Conjunto', imoveis: 'COUNT_cod_cter_t' } } },
```

Se os nomes das colunas forem outros, informe-os em `campos` (`diametro`, `material`, `sistema`,
`unidade`, `conjunto`, `imoveis`).

**Zoom e escala:** a roda do mouse, os botões + e −, o duplo clique (Shift + duplo clique afasta) e as
teclas `+`, `−` e `0` fazem zoom suave. Nos fluxogramas em SVG o zoom vai até 40x o desenho inteiro;
nas áreas do GIS, até 1 m = 40 px na tela. Ao aproximar, o mapa de fundo carrega blocos mais
detalhados só da parte visível. As áreas do GIS mostram a barra de escala (em metros) e a escala numérica.
Os ajustes ficam em `ZOOM`, no `js/config.js`.

**Mapa de fundo:** as áreas em GeoJSON mostram um mapa de ruas por baixo da rede (Esri World Street Map; se ele falhar,
o site passa sozinho para o OpenStreetMap). O botão 🗺️ da barra liga e desliga o mapa. Os servidores, o nível de zoom e a opacidade
ficam em `MAPA_FUNDO`, no `js/config.js`. O minimapa não mostra o mapa de fundo, porque o navegador
não carrega imagens externas dentro de uma miniatura.

> Os componentes atuais do Vale do Amanhecer 2.0 são **de teste**: as posições foram escolhidas
> na rede só para demonstrar o funcionamento. Os códigos são reais, por isso aparecem dados.

