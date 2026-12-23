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

// --- Parâmetros ajustáveis ---
export const LIMIAR_FP = 0.4;                         // Fator de Pesquisa crítico
export const JANELA_NOTURNA = { inicio: 0, fim: 6 };  // horas, inclusivo (00:00 a 06:59)
export const LIMIAR_SEM_DADOS_H = 6;                  // horas sem leitura até marcar "sem dados recentes"
export const DADOS_ATRASADOS_H = 26;                  // idade máxima do arquivo antes de avisar que está desatualizado
export const DADOS_TTL_MS = 10 * 60 * 1000;           // tempo em que o arquivo lido fica em memória
export const UNIDADES = { pressao: 'mca', vazao: 'l/s' };

export const ESCALA_INICIAL = 0.4, ESCALA_MIN = 0.05, ESCALA_MAX = 10;
export const LIMIAR_ARRASTO_PX = 5;                   // abaixo disso, o gesto é um clique, não um arrasto
