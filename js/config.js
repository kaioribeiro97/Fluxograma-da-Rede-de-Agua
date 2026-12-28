// =========================================================================
// CONFIGURAÇÃO GERAL
// Para incluir uma nova área: acrescente uma linha em AREAS.
//   id    -> usado no endereço da página (#/area/<id>)
//   svg   -> arquivo do fluxograma (na raiz do projeto)
//   ra    -> região administrativa no mapa inicial (nome do arquivo em data/mapa-df.json)
//   ponto -> opcional: [longitude, latitude] para marcar um ponto no mapa em vez de pintar a RA inteira
//   geojson -> em vez de "svg": camadas exportadas do GIS (ver README, seção GeoJSON)
//              { rede, conjuntos, componentes, campos }  (campos: nomes das colunas, se diferentes do padrão)
// =========================================================================
export const AREAS = [
    { id: 'paranoa', nome: 'Paranoá', svg: 'Paranoa.svg', ra: 'paranoa' },
    { id: 'vicente-pires', nome: 'Vicente Pires', svg: 'Vicente.svg', ra: 'vicente-pires' },
    { id: 'vale-do-amanhecer', nome: 'Vale do Amanhecer', svg: 'Vale do Amanhecer.svg', ra: 'planaltina' },
    { id: 'park-way', nome: 'Park Way', svg: 'Parkway.svg', ra: 'park-way' },
    // Teste: área montada direto das camadas do GIS (os componentes ainda são ilustrativos)
    {
        id: 'vale-do-amanhecer-2', nome: 'Vale do Amanhecer 2.0', ra: 'planaltina', ponto: [-47.6495, -15.6788],
        geojson: {
            rede: 'geo/vale-do-amanhecer/rede.geojson',
            conjuntos: 'geo/vale-do-amanhecer/conjuntos.geojson',
            componentes: 'geo/vale-do-amanhecer/componentes.geojson',
            campos: { conjunto: 'Conjunto', imoveis: 'COUNT_cod_cter_t' },
        },
    },
];

// Arquivo único de monitoramento. A primeira opção é a cópia local (gerada pelo
// script Python para testes no computador); a segunda é a versão oficial, que o
// script publica no ramo "dados" do GitHub, sobrescrevendo a anterior.
export const DADOS_URLS = [
    'data/monitoramento.json',
    'https://raw.githubusercontent.com/kaioribeiro97/Fluxograma-da-Rede-de-Agua/dados/monitoramento.json',
];
export const MAPA_DF_URL = 'data/mapa-df.json';

// Mapa de fundo (estilo ruas) das áreas em GeoJSON. Blocos (tiles) na projeção Web Mercator.
// Servidores sem chave de acesso, em ordem de preferência: se os blocos de um
// falharem, o site passa sozinho para o próximo.
//   url: {z} = zoom, {x}/{y} = bloco, {s} = um dos subdomínios (opcional)
export const MAPA_FUNDO = {
    servidores: [
        {   // Esri World Street Map: estilo parecido com o Google Maps
            url: 'https://server.arcgisonline.com/ArcGIS/rest/services/World_Street_Map/MapServer/tile/{z}/{y}/{x}',
            atribuicao: 'Mapa © Esri — Esri, HERE, Garmin, © OpenStreetMap contributors',
        },
        {   // OpenStreetMap padrão
            url: 'https://tile.openstreetmap.org/{z}/{x}/{y}.png',
            atribuicao: '© OpenStreetMap contributors',
        },
    ],
    zoom: 17,            // nível de detalhe (17 ≈ ruas e nomes legíveis ao aproximar)
    maxBlocos: 150,      // área muito grande: reduz o zoom até caber nesse número de blocos
    opacidade: 0.85,
};

// Componentes das áreas em GeoJSON: tipo e ícone de cada ponto.
// O tipo vem dos campos do GIS ASSETGROUP/ASSETTYPE (chave "grupo/subtipo" ou só "grupo").
// Se o ponto tiver um campo "equipamento", ele tem prioridade.
//   icone        -> nome do arquivo em pastaIcones (sem ".svg"); sem ícone, usa um símbolo simples
//   iconeFechado -> ícone quando o estado do GIS indica fechado (válvulas)
//   fonte        -> a água entra na rede por aqui (captação, reservatório)
//   emLinha:false-> não interrompe a rede quando "fechado" na manobra (ventosa, descarga, câmara…)
//   secundario   -> o nome só aparece ao aproximar o mapa
export const COMPONENTES_GEO = {
    pastaIcones: 'geo/Componentes/',
    campos: {
        grupo: 'ASSETGROUP', subtipo: 'ASSETTYPE',
        codigo: ['nomenclatura', 'codigo'],   // código igual ao do banco (puxa a telemetria)
        estado: 'presentstatus',              // situação atual da válvula
    },
    valoresFechado: ['0', 'fechado', 'fechada'],
    tipos: {
        '2':     { equipamento: 'Válvula de manobra', icone: 'VMA_Aberta', iconeFechado: 'VMA_Fechada', secundario: true },
        '3/202': { equipamento: 'Ventosa', icone: 'Ventosa', emLinha: false, secundario: true },
        '3/203': { equipamento: 'VRP', icone: 'Valvula redutora de Pressão' },
        '4/0':   { equipamento: 'Floculador', icone: 'Unidade de Tratamento', emLinha: false, secundario: true },
        '4/241': { equipamento: 'ETA', icone: 'Unidade de Tratamento' },
        '4/242': { equipamento: 'Elevatória' },
        '4/243': { equipamento: 'Reservatório', fonte: true },
        '4/244': { equipamento: 'Ponto de pitometria', icone: 'Camara', emLinha: false, secundario: true },
        '4/245': { equipamento: 'Reservatório (câmara)', fonte: true, secundario: true },
        '4/246': { equipamento: 'Conjunto motobomba', secundario: true },
        '4/247': { equipamento: 'Filtro', icone: 'Filtro', emLinha: false, secundario: true },
        '4/249': { equipamento: 'Unidade da ETA', icone: 'Unidade de Tratamento', emLinha: false, secundario: true },
        '4/251': { equipamento: 'Unidade da ETA', icone: 'Unidade de Tratamento', emLinha: false, secundario: true },
        '9':     { equipamento: 'Descarga', icone: 'Descarga', emLinha: false, secundario: true },
        '13':    { equipamento: 'Macro', icone: 'Macromedidor' },
        '15':    { equipamento: 'Captação', icone: 'Captação', fonte: true },
    },
    // Ícone pelo nome do equipamento, quando o ponto tiver o campo "equipamento"
    iconesPorEquipamento: [
        [/macro/i, 'Macromedidor'], [/vrp|redutora/i, 'Valvula redutora de Pressão'], [/ventosa/i, 'Ventosa'],
        [/descarga/i, 'Descarga'], [/capta/i, 'Captação'], [/filtro/i, 'Filtro'], [/c[aâ]mara|pitom/i, 'Camara'],
        [/eta|tratamento/i, 'Unidade de Tratamento'], [/v[aá]lvula|registro|vma/i, 'VMA_Aberta'],
    ],
    tamanho: 30,      // tamanho interno do desenho do ícone (não mexer)
    tamanhoPx: 18,    // tamanho do ícone na tela, em pixels (fica igual em qualquer zoom; cresce até 40% bem aproximado)
    zoomNomes: 4,     // nomes de válvulas, descargas etc. aparecem a partir desse zoom (4 = 4x o desenho inteiro)
};

// --- Parâmetros ajustáveis ---
export const LIMIAR_FP = 0.4;                         // Fator de Pesquisa crítico
export const JANELA_NOTURNA = { inicio: 0, fim: 6 };  // horas, inclusivo (00:00 a 06:59)
export const LIMIAR_SEM_DADOS_H = 6;                  // horas sem leitura até marcar "sem dados recentes"
export const DADOS_ATRASADOS_H = 26;                  // idade máxima do arquivo antes de avisar que está desatualizado
export const DADOS_TTL_MS = 10 * 60 * 1000;           // tempo em que o arquivo lido fica em memória
export const UNIDADES = { pressao: 'mca', vazao: 'l/s' };

export const ESCALA_INICIAL = 0.4, ESCALA_MIN = 0.05, ESCALA_MAX = 10;
export const ZOOM = {
    maxVezes: 40,          // fluxogramas em SVG: aproxima até 40x o desenho inteiro
    maxPxPorMetro: 40,     // áreas do GIS: aproxima até 1 m = 40 px na tela (nível de lote/calçada)
    passoBotao: 1.8,       // cada clique no + ou − (e duplo clique) multiplica o zoom por isso
    passoRoda: 1.35,       // cada "clique" da roda do mouse
    zoomMaxFundo: 18,      // nível máximo dos blocos do mapa de fundo ao aproximar (pode tentar 19 se a região tiver)
    maxBlocosDetalhe: 120, // blocos de detalhe carregados de uma vez (só a parte visível)
};
export const LIMIAR_ARRASTO_PX = 5;                   // abaixo disso, o gesto é um clique, não um arrasto
