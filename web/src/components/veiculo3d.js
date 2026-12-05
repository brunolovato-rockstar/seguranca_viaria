// Veículos desenhados no mapa com volume: vistos de cima (frente para cima), com teto, para-brisa, faróis,
// lanternas, rodas e sombra no chão. No marcador do mapa o desenho é montado em camadas (CSS 3D): com o mapa
// inclinado (modo 3D) as laterais aparecem e o veículo fica "em pé" sobre o relevo.

const DEFS = `<defs>
  <linearGradient id="v3-az" x1="0" x2="1"><stop offset="0" stop-color="#0A57A6"/><stop offset=".5" stop-color="#2E95F7"/><stop offset="1" stop-color="#0A57A6"/></linearGradient>
  <linearGradient id="v3-az-teto" x1="0" x2="1"><stop offset="0" stop-color="#1B78D8"/><stop offset=".45" stop-color="#6BB8FF"/><stop offset="1" stop-color="#1B78D8"/></linearGradient>
  <linearGradient id="v3-ama" x1="0" x2="1"><stop offset="0" stop-color="#B57900"/><stop offset=".5" stop-color="#FFC229"/><stop offset="1" stop-color="#B57900"/></linearGradient>
  <linearGradient id="v3-ama-teto" x1="0" x2="1"><stop offset="0" stop-color="#E2A100"/><stop offset=".5" stop-color="#FFD873"/><stop offset="1" stop-color="#E2A100"/></linearGradient>
  <linearGradient id="v3-cin" x1="0" x2="1"><stop offset="0" stop-color="#43546C"/><stop offset=".5" stop-color="#8A9DB8"/><stop offset="1" stop-color="#43546C"/></linearGradient>
  <linearGradient id="v3-vid" x1="0" y1="0" x2="0" y2="1"><stop offset="0" stop-color="#A9D2F7"/><stop offset="1" stop-color="#22405F"/></linearGradient>
  <linearGradient id="v3-vid2" x1="0" y1="1" x2="0" y2="0"><stop offset="0" stop-color="#A9D2F7"/><stop offset="1" stop-color="#22405F"/></linearGradient>
</defs>`;
const farois = (y, x1, x2) => `<ellipse cx="${x1}" cy="${y}" rx="1.9" ry="1" fill="#FFF6C8"/><ellipse cx="${x2}" cy="${y}" rx="1.9" ry="1" fill="#FFF6C8"/>`;
const lanternas = (y, x1, x2) => `<rect x="${x1 - 2}" y="${y}" width="4" height="1.3" rx=".6" fill="#E5484D"/><rect x="${x2 - 2}" y="${y}" width="4" height="1.3" rx=".6" fill="#E5484D"/>`;
const roda = (x, y, w = 3, h = 7) => `<rect x="${x}" y="${y}" width="${w}" height="${h}" rx="1.2"/>`;

/** w×h = tamanho na tela (px) · vb = viewBox · alt = altura do volume (px) · lado = cor das laterais. */
const ICONES = {
  carro: {
    w: 24, h: 40, vb: '0 0 24 40', alt: 10, lado: '#0A4C8F',
    silhueta: '<rect x="3" y="2" width="18" height="36" rx="7"/>',
    rodas: roda(1.4, 7) + roda(19.6, 7) + roda(1.4, 26) + roda(19.6, 26),
    topo: `<rect x="3" y="2" width="18" height="36" rx="7" fill="url(#v3-az)" stroke="#fff" stroke-width="1.1"/>
      <path d="M6.5 6.5Q12 4 17.5 6.5" stroke="#fff" stroke-opacity=".5" fill="none" stroke-width=".9"/>
      <rect x="5.4" y="9.5" width="13.2" height="19.5" rx="3.6" fill="url(#v3-az-teto)"/>
      <path d="M6 10.6Q12 7.8 18 10.6L17 14.2Q12 12.8 7 14.2Z" fill="url(#v3-vid)"/>
      <path d="M7 26.4Q12 27.5 17 26.4L17.7 29.6Q12 31.2 6.3 29.6Z" fill="url(#v3-vid2)"/>
      <rect x="8.5" y="15.5" width="7" height="8" rx="2" fill="#fff" fill-opacity=".16"/>
      <rect x="1.4" y="11.2" width="2.2" height="1.6" rx=".6" fill="#0A4C8F"/><rect x="20.4" y="11.2" width="2.2" height="1.6" rx=".6" fill="#0A4C8F"/>
      ${farois(3.6, 7.3, 16.7)}${lanternas(36.3, 7, 17)}`,
  },
  caminhonete: {
    w: 24, h: 44, vb: '0 0 24 44', alt: 11, lado: '#0A4C8F',
    silhueta: '<rect x="3" y="2" width="18" height="40" rx="5"/>',
    rodas: roda(1.4, 6) + roda(19.6, 6) + roda(1.4, 31) + roda(19.6, 31),
    topo: `<rect x="3" y="2" width="18" height="40" rx="5" fill="url(#v3-az)" stroke="#fff" stroke-width="1.1"/>
      <rect x="5" y="7" width="14" height="13" rx="3" fill="url(#v3-az-teto)"/>
      <path d="M5.6 8.4Q12 5.8 18.4 8.4L17.6 11.6Q12 10.4 6.4 11.6Z" fill="url(#v3-vid)"/>
      <rect x="5.4" y="21.5" width="13.2" height="18.5" rx="1.4" fill="#0B3F78" stroke="#fff" stroke-opacity=".7" stroke-width=".8"/>
      <path d="M7 25h10M7 29h10M7 33h10M7 37h10" stroke="#fff" stroke-opacity=".18" stroke-width=".9"/>
      ${farois(3.6, 7.3, 16.7)}${lanternas(40.4, 7, 17)}`,
  },
  van: {
    w: 24, h: 44, vb: '0 0 24 44', alt: 14, lado: '#0A4C8F',
    silhueta: '<rect x="3" y="2" width="18" height="40" rx="4"/>',
    rodas: roda(1.4, 5) + roda(19.6, 5) + roda(1.4, 32) + roda(19.6, 32),
    topo: `<rect x="3" y="2" width="18" height="40" rx="4" fill="url(#v3-az)" stroke="#fff" stroke-width="1.1"/>
      <path d="M5 5Q12 3 19 5L18.2 9Q12 7.8 5.8 9Z" fill="url(#v3-vid)"/>
      <rect x="5" y="10.5" width="14" height="29" rx="1.6" fill="url(#v3-az-teto)"/>
      <path d="M7 16h10M7 22h10M7 28h10M7 34h10" stroke="#fff" stroke-opacity=".22" stroke-width=".8"/>
      ${farois(3, 7, 17)}${lanternas(40.4, 7, 17)}`,
  },
  caminhao: {
    w: 26, h: 72, vb: '0 0 26 72', alt: 18, lado: '#3A4A60',
    silhueta: '<rect x="4" y="2" width="18" height="15" rx="3"/><rect x="2" y="19" width="22" height="51" rx="2"/>',
    rodas: roda(2.4, 6, 3, 6) + roda(20.6, 6, 3, 6) + roda(0.4, 44, 3, 8) + roda(22.6, 44, 3, 8) + roda(0.4, 56, 3, 8) + roda(22.6, 56, 3, 8),
    topo: `<rect x="4" y="2" width="18" height="15" rx="3" fill="url(#v3-az)" stroke="#fff" stroke-width="1.1"/>
      <path d="M6 4.6Q13 2.6 20 4.6L19.2 8.4Q13 7.2 6.8 8.4Z" fill="url(#v3-vid)"/>
      <rect x="6.4" y="9.6" width="13.2" height="6" rx="1.4" fill="url(#v3-az-teto)"/>
      <rect x="2" y="19" width="22" height="51" rx="2" fill="url(#v3-cin)" stroke="#fff" stroke-width="1.1"/>
      <path d="M5 26h16M5 34h16M5 42h16M5 50h16M5 58h16" stroke="#fff" stroke-opacity=".28" stroke-width="1"/>
      <rect x="9" y="21" width="8" height="47" rx="1" fill="#fff" fill-opacity=".1"/>
      ${farois(3.3, 8, 18)}${lanternas(68.4, 6, 20)}`,
  },
  onibus: {
    w: 24, h: 66, vb: '0 0 24 66', alt: 18, lado: '#8A5C00',
    silhueta: '<rect x="2" y="2" width="20" height="62" rx="4"/>',
    rodas: roda(0.4, 8, 3, 7) + roda(20.6, 8, 3, 7) + roda(0.4, 46, 3, 7) + roda(20.6, 46, 3, 7),
    topo: `<rect x="2" y="2" width="20" height="62" rx="4" fill="url(#v3-ama)" stroke="#fff" stroke-width="1.1"/>
      <path d="M4 4.6Q12 2.6 20 4.6L19.3 9Q12 7.8 4.7 9Z" fill="url(#v3-vid)"/>
      <rect x="4.6" y="10.5" width="14.8" height="51" rx="2.4" fill="url(#v3-ama-teto)"/>
      <rect x="2.6" y="12" width="2" height="48" rx=".8" fill="#22405F" fill-opacity=".85"/><rect x="19.4" y="12" width="2" height="48" rx=".8" fill="#22405F" fill-opacity=".85"/>
      <rect x="8" y="20" width="8" height="10" rx="1.4" fill="#fff" fill-opacity=".55" stroke="#9A6A00" stroke-width=".6"/>
      <rect x="9" y="40" width="6" height="5" rx="1" fill="#fff" fill-opacity=".35"/>
      ${farois(3.5, 7, 17)}${lanternas(62.3, 6.5, 17.5)}`,
  },
  moto: {
    w: 14, h: 34, vb: '0 0 14 34', alt: 8, lado: '#0A4C8F',
    silhueta: '<rect x="3" y="7" width="8" height="20" rx="4"/>',
    rodas: '<rect x="5" y="1" width="4" height="7" rx="2"/><rect x="5" y="26" width="4" height="7" rx="2"/>',
    topo: `<rect x="5" y="1" width="4" height="7" rx="2" fill="#1d232b" stroke="#fff" stroke-width=".8"/><rect x="5" y="26" width="4" height="7" rx="2" fill="#1d232b" stroke="#fff" stroke-width=".8"/>
      <rect x="3" y="7" width="8" height="20" rx="4" fill="url(#v3-az)" stroke="#fff" stroke-width="1.1"/>
      <path d="M1.5 9h11" stroke="#1d232b" stroke-width="1.4" stroke-linecap="round"/>
      <circle cx="7" cy="15.5" r="3.4" fill="#1d232b"/><circle cx="6.1" cy="14.6" r="1.1" fill="#fff" fill-opacity=".55"/>
      <ellipse cx="7" cy="2.4" rx="1.3" ry=".8" fill="#FFF6C8"/>`,
  },
};

/** Categoria do veículo pelo tipo que a câmera mandou (em português ou inglês). */
export function categoriaVeiculo(tipo) {
  const t = String(tipo || '').normalize('NFD').replace(/[̀-ͯ]/g, '').toLowerCase();
  return /moto/.test(t) ? 'moto'
    : /onibus|bus/.test(t) ? 'onibus'
      : /caminhonete|pickup|pick-up/.test(t) ? 'caminhonete'
        : /caminh|truck|carreta|tanque|reboque|trator/.test(t) ? 'caminhao'
          : /van|utilit|furg/.test(t) ? 'van' : 'carro';
}
export const CATEGORIAS = [['carro', 'Carro'], ['caminhonete', 'Caminhonete'], ['van', 'Van'], ['caminhao', 'Caminhão'], ['onibus', 'Ônibus'], ['moto', 'Moto']];

/** Só o desenho de cima (legenda, listas). */
export const iconeTopo = (k) => { const ic = ICONES[k] || ICONES.carro; return { ...ic, svg: DEFS + ic.topo }; };

/**
 * Marcador do mapa em camadas: sombra no chão, laterais (fatias da silhueta, mais escuras embaixo, com as rodas)
 * e o teto no alto. Com o mapa inclinado, as fatias se separam e o veículo ganha volume.
 */
export function iconeVeiculo(tipo) {
  const k = categoriaVeiculo(tipo);
  const ic = ICONES[k];
  const camada = (z, inner) => `<svg viewBox="${ic.vb}" style="transform:translateZ(${z}px)">${inner}</svg>`;
  let html = `<svg class="v3d-sombra" viewBox="${ic.vb}"><g fill="#000">${ic.silhueta}${ic.rodas}</g></svg>`;
  for (let z = 1; z < ic.alt; z += 1) {
    const escuro = ((ic.alt - z) / ic.alt) * 0.45;
    html += camada(z, `<g fill="${ic.lado}">${ic.silhueta}</g><g fill="#000" fill-opacity="${escuro.toFixed(2)}">${ic.silhueta}</g>${z <= 3 ? `<g fill="#14181d">${ic.rodas}</g>` : ''}`);
  }
  html += camada(ic.alt, DEFS + ic.topo);
  return { k, w: ic.w, h: ic.h, vb: ic.vb, html, svg: `<svg viewBox="${ic.vb}">${DEFS}${ic.topo}</svg>` };
}
