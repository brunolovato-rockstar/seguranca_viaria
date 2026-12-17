# Gera o PDF do dicionário de dados da API da PRF (v1.5).
# Uso: python3 docs/gerar_dicionario_prf.py [saida.pdf]   (precisa de: pip install reportlab; fontes DejaVu)
import json, os, sys
from reportlab.lib.pagesizes import A4
from reportlab.platypus import SimpleDocTemplate, Paragraph, Spacer, Table, TableStyle, Preformatted, KeepTogether
from reportlab.lib.styles import ParagraphStyle
from reportlab.lib import colors
from reportlab.lib.units import mm
from reportlab.pdfbase import pdfmetrics
from reportlab.pdfbase.ttfonts import TTFont
from reportlab.pdfbase.pdfmetrics import registerFontFamily
from reportlab.lib.utils import ImageReader

AQUI = os.path.dirname(os.path.abspath(__file__))
OUT = sys.argv[1] if len(sys.argv) > 1 else os.path.join(AQUI, 'Dicionario_Integracao_PRF_v1.5.pdf')
LOGO = os.path.join(AQUI, '..', 'web', 'src', 'assets', 'logo_allwhite.png')
VERSAO, DATA = '1.5', '14/12/2026'

F = '/usr/share/fonts/truetype/dejavu/'
pdfmetrics.registerFont(TTFont('Sans', F + 'DejaVuSans.ttf'))
pdfmetrics.registerFont(TTFont('Sans-B', F + 'DejaVuSans-Bold.ttf'))
pdfmetrics.registerFont(TTFont('Mono', F + 'DejaVuSansMono.ttf'))
registerFontFamily('Sans', normal='Sans', bold='Sans-B', italic='Sans', boldItalic='Sans-B')

AZUL = colors.HexColor('#0B2246'); CINZA = colors.HexColor('#5A6878'); LINHA = colors.HexColor('#E0E6EE'); FUNDO = colors.HexColor('#F1F4F8')
TXT = colors.HexColor('#18222D')
st = lambda n, **k: ParagraphStyle(n, fontName=k.pop('font', 'Sans'), **k)
H1 = st('h1', fontSize=17, leading=21, textColor=AZUL, font='Sans-B', spaceAfter=2)
SUB = st('sub', fontSize=9.5, leading=13, textColor=CINZA, spaceAfter=10)
H2 = st('h2', fontSize=11.5, leading=15, textColor=AZUL, font='Sans-B', spaceBefore=10, spaceAfter=5, keepWithNext=1)
P = st('p', fontSize=9.2, leading=13, textColor=TXT)
CEL = st('cel', fontSize=8.4, leading=11, textColor=TXT)
CELB = st('celb', fontSize=8.4, leading=11, textColor=AZUL, font='Mono')
CODE = st('code', fontSize=7.6, leading=9.6, font='Mono', textColor=TXT)
NOTA = st('nota', fontSize=8, leading=11, textColor=CINZA)
M = lambda x: '<font face="Mono">%s</font>' % x


def page(c, d):
    w, h = A4
    c.saveState()
    c.setFillColor(AZUL); c.rect(0, h - 18 * mm, w, 18 * mm, fill=1, stroke=0)
    img = ImageReader(LOGO); iw, ih = img.getSize(); lh = 6.5 * mm
    c.drawImage(img, 15 * mm, h - 12.2 * mm, width=lh * iw / ih, height=lh, mask='auto')
    c.setFillColor(colors.white); c.setFont('Sans-B', 10.5); c.drawRightString(w - 15 * mm, h - 10.6 * mm, 'Segurança Viária')
    c.setFillColor(CINZA); c.setFont('Sans', 7.5)
    c.drawString(15 * mm, 10 * mm, f'Pumatronix · Integração Segurança Viária × PRF · v{VERSAO} · {DATA}')
    c.drawRightString(w - 15 * mm, 10 * mm, f'Página {d.page}')
    c.restoreState()


def caixa(txt):
    b = Table([[Preformatted(txt, CODE)]], colWidths=[180 * mm])
    b.setStyle(TableStyle([('BACKGROUND', (0, 0), (-1, -1), FUNDO), ('BOX', (0, 0), (-1, -1), 0.6, LINHA), ('LEFTPADDING', (0, 0), (-1, -1), 8),
                           ('TOPPADDING', (0, 0), (-1, -1), 6), ('BOTTOMPADDING', (0, 0), (-1, -1), 6)]))
    return b


def tabela(rows, cw, mono0=True):
    t = Table([[Paragraph(c, CELB if j == 0 and i and mono0 else CEL) for j, c in enumerate(r)] for i, r in enumerate(rows)], colWidths=cw, repeatRows=1)
    t.setStyle(TableStyle([('BACKGROUND', (0, 0), (-1, 0), AZUL), ('LINEBELOW', (0, 0), (-1, -1), 0.4, LINHA),
                           ('ROWBACKGROUNDS', (0, 1), (-1, -1), [colors.white, FUNDO]), ('VALIGN', (0, 0), (-1, -1), 'TOP'),
                           ('TOPPADDING', (0, 0), (-1, -1), 3.5), ('BOTTOMPADDING', (0, 0), (-1, -1), 3.5)]))
    for c in range(len(rows[0])):
        t._cellvalues[0][c] = Paragraph(rows[0][c], st('hc%d' % c, fontSize=8.4, leading=11, textColor=colors.white, font='Sans-B'))
    return t


ANALITICOS = [('cinto', 'Condutor sem cinto'), ('contramao', 'Contramão'), ('crianca_moto', 'Criança na moto'), ('crianca_banco', 'Criança no banco dianteiro'), ('estacionamento', 'Estacionamento irregular'), ('velocidade', 'Excesso de velocidade'), ('fumar', 'Fumar ao dirigir'), ('faixa', 'Mudança de faixa proibida'), ('devagar', 'Muito devagar'), ('distancia_seg', 'Não guardar distância de segurança'), ('passageiro', 'Passageiro sem cinto'), ('faixa_direita', 'Pesado fora da faixa da direita'), ('cacamba', 'Pessoas na caçamba'), ('capacete', 'Sem capacete'), ('sobrecarga', 'Sobrecarga de passageiros'), ('celular', 'Uso de celular'), ('naomotor', 'Veículo não motorizado'), ('vel_media', 'Velocidade média')]

EXEMPLO = {
    "total": 2,
    "proximo": "2026-12-02T14:08:01.404-03:00",
    "ha_mais": False,
    "registros": [
        {
            "id": 1941,
            "situacao": "aprovado",
            "descarte": None,
            "analitico": "vel_media",
            "analitico_nome": "Velocidade média",
            "enquadramentos": [{"codigo": None, "artigo": "Art. 218, I", "descricao": "Transitar em velocidade superior à máxima permitida em até 20%", "gravidade": "media"}],
            "registros_juntados": [],
            "ocorrido_em": "2026-11-29T17:06:41-03:00",
            "placa": "SME2K40",
            "placa_corrigida": False,
            "placa_ocr": None,
            "veiculo_tipo": "Caminhonete",
            "veiculo_marca": "Volkswagen",
            "veiculo_modelo": None,
            "veiculo_cor": "Prata",
            "velocidade_kmh": 92,
            "limite_kmh": 80,
            "faixa": 1,
            "camera": "CAM-02",
            "rodovia": "BR-376",
            "km": 612.0,
            "sentido": "N",
            "latitude": -25.5418,
            "longitude": -49.1842,
            "velocidade_media": {
                "trecho": "BR-376 · Trecho teste A→B",
                "distancia_m": 2000,
                "tempo_s": 78,
                "velocidade_kmh": 92.3,
                "limite_kmh": 80,
                "tolerancia_kmh": 7,
                "entrada": {
                    "camera": "CAM-01",
                    "passou_em": "2026-11-29T17:05:23-03:00"
                },
                "saida": {
                    "camera": "CAM-02",
                    "passou_em": "2026-11-29T17:06:41-03:00"
                }
            },
            "validado_por": "jsilva",
            "validado_em": "2026-12-02T14:08:01-03:00",
            "revisado_por": "mrocha",
            "revisado_em": "2026-12-02T15:20:44-03:00",
            "lote": {"id": 37, "dia": "2026-12-02"},
            "liberado_em": "2026-12-02T23:00:00.312-03:00",
            "reenvio": False
        },
        {
            "id": 1952,
            "situacao": "descartado",
            "descarte": {
                "motivo": "Placa ilegível",
                "observacao": None,
                "juntado_a": None,
                "descartado_por": "jsilva",
                "descartado_em": "2026-12-02T14:12:09-03:00"
            },
            "analitico": "celular",
            "analitico_nome": "Uso de celular",
            "enquadramentos": [],
            "registros_juntados": [],
            "ocorrido_em": "2026-12-02T09:41:17-03:00",
            "placa": None,
            "...": "(demais campos como no aprovado)",
            "lote": {"id": 38, "dia": "2026-12-02"},
            "liberado_em": "2026-12-02T23:00:00.318-03:00",
            "reenvio": False
        }
    ]
}

ROTINA = """desde = último "proximo" guardado (na primeira vez, vazio)
a cada 1 minuto:
    repetir:
        r = GET /api/prf/v1/registros?desde=<desde>&limite=500
        gravar/atualizar cada registro de r.registros pelo id
        (situacao = "aprovado" ou "descartado")
        (sugerido) ao fechar um lote inteiro: POST /lotes/{id}/confirmar
        desde = r.proximo        (guardar só depois de gravar)
    enquanto r.ha_mais"""

doc = SimpleDocTemplate(OUT, pagesize=A4, leftMargin=15 * mm, rightMargin=15 * mm, topMargin=26 * mm, bottomMargin=18 * mm,
                        title=f'Dicionário de dados – Integração Segurança Viária × PRF (v{VERSAO})', author='Pumatronix')
s = []
s.append(Paragraph('Dicionário de dados – Integração com a PRF', H1))
s.append(Paragraph(f'Versão {VERSAO} · consulta por GET dos registros decididos na triagem: aprovados e descartados, só os dados', SUB))

s.append(Paragraph('Como funciona', H2))
s.append(Paragraph(
    'A PRF consulta o sistema e recebe os registros de infração <b>já decididos na triagem</b>: os <b>aprovados</b> e os <b>descartados</b> '
    '(campo ' + M('situacao') + '; o descartado traz o motivo em ' + M('descarte') + '). Os registros saem em <b>lotes diários</b>, um por tipo de infração, '
    'que fecham na rotina da noite (padrão 23h); só então ficam disponíveis, na ordem em que foram liberados. '
    'A API entrega <b>só os dados</b>: sem fotos e sem vídeo. ' 
    'Para buscar as próximas, repita a consulta passando em ' + M('desde') + ' o valor de ' + M('proximo') + ' da resposta anterior; '
    'enquanto ' + M('ha_mais') + ' for ' + M('true') + ', ainda há registros. '
    'Se o agente corrigir a placa depois da entrega, o registro volta com o <b>mesmo ' + M('id') + '</b> e ' + M('reenvio') + ' = true; substitua o anterior. '
    'Datas em ISO 8601 com fuso -03:00; placas sem hífen; coordenadas em WGS84.', P))

s.append(Paragraph('Acesso', H2))
s.append(Paragraph(
    'Cada sistema ou equipe da PRF usa um <b>token próprio</b>, gerado pelo administrador do Segurança Viária em <b>Sistema → Integração PRF</b> '
    'e enviado por canal seguro. O token vai no cabeçalho de toda chamada e pode ser revogado a qualquer momento sem afetar os demais. '
    'Todas as consultas ficam registradas (data, IP, rota e quantidade).', P))
s.append(Spacer(1, 4))
s.append(caixa('GET https://<servidor>/api/prf/v1/registros?desde=2026-12-02T00:00:00-03:00&limite=100\nAuthorization: Bearer sv_xxxxxxxxxxxxxxxxxxxxxxxxxxxxxxxx'))

s.append(Paragraph('Endpoints', H2))
s.append(tabela([['Rota', 'Retorna'],
                 ['GET /api/prf/v1/status', 'Teste de conexão e do token: ' + M('{ ok, versao, servidor_em, token, midia }')],
                 ['GET /api/prf/v1/registros', 'Registros liberados (aprovados e descartados), em ordem de liberação (parâmetros abaixo)'],
                 ['GET /api/prf/v1/registros/{id}', 'Um registro, no mesmo formato'],
                 ['GET /api/prf/v1/lotes?dias=7', 'Lotes fechados: ' + M('{ lotes: [ { id, analitico, dia, situacao, registros, aprovados, descartados, coletados, liberado_em, coletado_em, confirmado_em } ] }') + '. Filtro opcional ' + M('situacao') + ' = liberado, coletado, confirmado ou pendente'],
                 ['GET /api/prf/v1/lotes/{id}', 'Os registros de um lote (alternativa ao cursor por ' + M('desde') + ')'],
                 ['POST /api/prf/v1/lotes/{id}/confirmar', '<b>Sugerido.</b> Confirma que o sistema da PRF gravou todos os registros do lote. Corpo opcional ' + M('{ "registros": N }') + '. Resposta: ' + M('{ id, situacao: "confirmado", registros, confirmado_em }')],
                 ['GET /api/prf/v1/analiticos', 'Tabela de códigos de infração: ' + M('{ analiticos: [ { codigo, nome } ] }')]],
                [74 * mm, 106 * mm]))
s.append(Spacer(1, 6))
s.append(tabela([['Parâmetro', 'Tipo', 'Descrição'],
                 ['desde', 'data-hora', 'Registros liberados depois deste momento (use o ' + M('proximo') + ' da resposta anterior). Sem ele, vem desde o início.'],
                 ['limite', 'inteiro', 'Quantidade por consulta: padrão 100, máximo 500. Pode vir um pouco acima para não dividir registros liberados no mesmo instante.']],
                [30 * mm, 25 * mm, 125 * mm]))
s.append(Spacer(1, 6))
s.append(tabela([['Campo da resposta', 'Tipo', 'Descrição'],
                 ['total', 'inteiro', 'Quantidade de registros neste lote'],
                 ['proximo', 'data-hora', 'Valor para o ' + M('desde') + ' da próxima consulta (guarde-o)'],
                 ['ha_mais', 'booleano', 'true = ainda há registros depois deste lote; consulte de novo em seguida'],
                 ['registros', 'lista', 'Os registros (campos abaixo)']],
                [38 * mm, 26 * mm, 116 * mm]))

campos = [
    ('id', 'inteiro', 'Número único do registro'),
    ('situacao', 'texto', M('aprovado') + ' = infração confirmada na triagem; ' + M('descartado') + ' = não confirmada (ver ' + M('descarte') + ')'),
    ('descarte', 'objeto | null', 'Só nos descartados (tabela adiante); null nos aprovados'),
    ('analitico', 'texto', 'Código da infração detectada pela câmera (tabela adiante)'),
    ('analitico_nome', 'texto', 'Nome legível da infração'),
    ('enquadramentos', 'lista', 'Aprovados: ' + M('[ { codigo, artigo, descricao, gravidade } ]') + ' confirmados pelo agente (' + M('codigo') + ' null até a tabela oficial ser carregada). Descartados: lista vazia'),
    ('registros_juntados', 'lista de inteiros', 'Ids de registros da mesma passagem juntados a este (chegam como descartados, com ' + M('descarte.juntado_a') + ' = este id)'),
    ('ocorrido_em', 'data-hora', 'Data e hora da detecção pela câmera'),
    ('placa', 'texto | null', 'Placa final, sem hífen; null = não lida'),
    ('placa_corrigida', 'booleano', 'true se o agente corrigiu a placa lida pela câmera'),
    ('placa_ocr', 'texto | null', 'Leitura original da câmera, quando corrigida'),
    ('veiculo_tipo', 'texto | null', 'Tipo reconhecido (ex.: Passeio, Caminhonete, Caminhão, Motocicleta)'),
    ('veiculo_marca', 'texto | null', 'Marca reconhecida'),
    ('veiculo_modelo', 'texto | null', 'Modelo reconhecido (quando a câmera informa)'),
    ('veiculo_cor', 'texto | null', 'Cor reconhecida'),
    ('velocidade_kmh', 'inteiro | null', 'Velocidade medida; null = câmera sem medição'),
    ('limite_kmh', 'inteiro | null', 'Limite da via, nas infrações de velocidade'),
    ('faixa', 'inteiro | null', 'Faixa de rolamento (1 = mais à direita)'),
    ('camera', 'texto', 'Código do equipamento (ex.: CAM-01)'),
    ('rodovia', 'texto | null', 'Rodovia da câmera (ex.: BR-376)'),
    ('km', 'decimal | null', 'Quilômetro da câmera'),
    ('sentido', 'texto | null', 'Sentido da pista: N, S, L ou O'),
    ('latitude / longitude', 'decimal', 'Posição da câmera (WGS84, 6 casas)'),
    ('velocidade_media', 'objeto | null', 'Só em ' + M('vel_media') + ': medição no trecho (tabela adiante)'),
    ('validado_por / validado_em', 'texto / data-hora', 'Agente que validou (1ª etapa) e quando; null nos descartados antes da validação'),
    ('revisado_por / revisado_em', 'texto / data-hora', 'Revisor que aprovou (2ª etapa) e quando; null quando não houve revisão'),
    ('lote', 'objeto', M('{ id, dia }') + ': lote diário do tipo de infração em que o registro saiu'),
    ('liberado_em', 'data-hora', 'Quando ficou disponível para a PRF (fechamento do lote ou correção posterior)'),
    ('reenvio', 'booleano', 'true = já entregue antes e alterado depois (placa corrigida, registro reaberto); substitua o anterior pelo id'),
]
s.append(Paragraph('Dicionário de campos (cada registro)', H2))
s.append(tabela([['Campo', 'Tipo', 'Descrição']] + [list(c) for c in campos], [38 * mm, 26 * mm, 116 * mm]))

s.append(KeepTogether([Paragraph('Objeto descarte (só nos descartados)', H2), tabela([
    ['Campo', 'Tipo', 'Descrição'],
    ['motivo', 'texto', 'Motivo escolhido pelo agente na lista de motivos de descarte (ex.: Placa ilegível, Falso positivo do analítico)'],
    ['observacao', 'texto | null', 'Texto livre do agente, quando escrito'],
    ['juntado_a', 'inteiro | null', 'Mesma passagem: id do registro que ficou valendo (este foi juntado a ele)'],
    ['descartado_por', 'texto', 'Usuário que descartou'],
    ['descartado_em', 'data-hora', 'Quando foi descartado']],
    [38 * mm, 26 * mm, 116 * mm])]))

s.append(KeepTogether([Paragraph('Objeto velocidade_media', H2), tabela([
    ['Campo', 'Tipo', 'Descrição'],
    ['trecho', 'texto', 'Nome do trecho monitorado'],
    ['distancia_m', 'inteiro', 'Distância entre as câmeras de entrada e saída, em metros'],
    ['tempo_s', 'decimal', 'Tempo que o veículo levou no trecho, em segundos'],
    ['velocidade_kmh', 'decimal', 'Velocidade média calculada (distância ÷ tempo)'],
    ['limite_kmh / tolerancia_kmh', 'inteiro', 'Limite do trecho e tolerância aplicada'],
    ['entrada / saida', 'objeto', M('{ camera, passou_em }') + ': câmera e horário de passagem em cada ponta']],
    [38 * mm, 26 * mm, 116 * mm])]))

half = (len(ANALITICOS) + 1) // 2
grid = []
for i in range(half):
    a = ANALITICOS[i]; b = ANALITICOS[i + half] if i + half < len(ANALITICOS) else ('', '')
    grid.append([Paragraph(a[0], CELB), Paragraph(a[1], CEL), Paragraph(b[0], CELB), Paragraph(b[1], CEL)])
t = Table(grid, colWidths=[30 * mm, 60 * mm, 30 * mm, 60 * mm])
t.setStyle(TableStyle([('LINEBELOW', (0, 0), (-1, -1), 0.4, LINHA), ('VALIGN', (0, 0), (-1, -1), 'TOP'),
                       ('TOPPADDING', (0, 0), (-1, -1), 3), ('BOTTOMPADDING', (0, 0), (-1, -1), 3)]))
s.append(KeepTogether([Paragraph('Códigos de infração (analitico)', H2), t, Spacer(1, 3),
                       Paragraph('A lista atual também sai em ' + M('GET /api/prf/v1/analiticos') + '. Códigos novos podem surgir: '
                                 'trate um código desconhecido pelo ' + M('analitico_nome') + '.', NOTA)]))

ex1 = dict(EXEMPLO, registros=[EXEMPLO['registros'][0], '… (segundo registro abaixo)'])
s.append(Paragraph('Exemplo de resposta', H2))
s.append(caixa(json.dumps(ex1, ensure_ascii=False, indent=2)))
s.append(Spacer(1, 4))
s.append(KeepTogether([Paragraph('Segundo registro da mesma resposta: um descartado', NOTA), Spacer(1, 2),
                       caixa(json.dumps(EXEMPLO['registros'][1], ensure_ascii=False, indent=2)), Spacer(1, 3),
                       Paragraph('Registros ilustrativos do ambiente de testes; agentes, km e enquadramento são exemplos.', NOTA)]))

s.append(KeepTogether([Paragraph('Rotina sugerida de coleta', H2), caixa(ROTINA)]))

s.append(KeepTogether([Paragraph('Erros', H2), tabela([['HTTP', 'Quando', 'O que fazer'],
                 ['400', 'desde em formato inválido', 'Envie ISO 8601, ex.: 2026-12-02T00:00:00-03:00 (codifique o “+” como %2B)'],
                 ['401', 'Token ausente, inválido ou revogado', 'Peça um novo token ao administrador'],
                 ['404', 'Registro inexistente ou ainda não liberado (o lote dele não fechou)', 'Siga para o próximo'],
                 ['409', 'Confirmação de um lote com registros ainda não coletados, ou com quantidade diferente', 'Colete o lote (GET /lotes/{id}) e confirme de novo'],
                 ['500', 'Falha temporária no servidor', 'Tente de novo em instantes, com o mesmo desde']],
                [16 * mm, 64 * mm, 100 * mm])]))
s.append(Spacer(1, 3))
s.append(Paragraph('Corpo de erro: ' + M('{ "erro": "mensagem" }') + '. A consulta pode ser repetida sem problema: o mesmo ' + M('desde') + ' devolve os mesmos registros.', NOTA))

s.append(KeepTogether([Paragraph('Histórico de versões', H2), tabela([
    ['Versão', 'Data', 'Mudanças'],
    ['1.0', '24/11/2026', 'Proposta inicial: consulta por GET das infrações validadas'],
    ['1.1', '02/12/2026', 'API implementada. Token próprio por sistema, gerado e revogado pelo administrador. Cursor por liberado_em, com ha_mais e reenvio '
                          'após correção de placa. Novos campos: veiculo_marca, veiculo_modelo, limite_kmh, sentido, velocidade_media, liberado_em. '
                          'Endpoints status, analiticos e registro por id. Tabela de códigos completa (18).'],
    ['1.2', '02/12/2026', 'Clipe de vídeo automático da infração: campos video e video_infracao_s e rota /registros/{id}/video.mp4.'],
    ['1.3', '08/12/2026', 'Triagem com lotes diários por tipo de infração: campos lote, revisado_por, revisado_em; rotas /lotes e /lotes/{id}.'],
    ['1.4', '10/12/2026', 'Enquadramentos confirmados pelo agente (enquadramentos) e registros da mesma passagem (registros_juntados).'],
    ['1.5', '14/12/2026', 'Entrega também os descartados: campos situacao e descarte; /lotes com aprovados e descartados. '
                          'Só os dados: imagens, video e video_infracao_s deixam de vir (rotas de mídia desativadas no servidor). '
                          'Filtro /lotes?situacao= e confirmação de recebimento do lote (POST /lotes/{id}/confirmar, sugerida).']],
    [16 * mm, 22 * mm, 142 * mm], mono0=False)]))

doc.build(s, onFirstPage=page, onLaterPages=page)
print(OUT)
