#!/usr/bin/env python3
"""
Gera os ícones do jogo (tela inicial, manifest e favicon) em public/icons/.

Símbolo: a maleta dourada da própria abertura (image-assets/tela-home.PNG, que
não é alterada), sobre fundo chocolate, com uma fita rosa-choque. Sem texto e
sem cantos arredondados: quem recorta o formato é o sistema.

Requisito: Python 3 + Pillow. Uso: python3 scripts/preparar-icones.py
"""
import math
from pathlib import Path

from PIL import Image, ImageChops, ImageDraw, ImageFilter

RAIZ = Path(__file__).resolve().parent.parent
SAIDA = RAIZ / "public" / "icons"

# Região da maleta na abertura. Os contornos abaixo estão nesta região
# ampliada 6 vezes.
REGIAO, ESCALA = (1240, 695, 1460, 855), 6
CORPO = [(92, 840), (100, 790), (135, 520), (158, 300), (185, 262), (230, 248), (322, 244), (325, 224),
         (345, 217), (445, 224), (455, 250), (497, 256), (1000, 305), (1010, 282), (1110, 288), (1138, 300),
         (1142, 322), (1190, 325), (1262, 355), (1315, 385), (1320, 420), (1292, 790), (1278, 840),
         (1240, 866), (1100, 862), (130, 868)]
ALCA = [(520, 258), (518, 165), (535, 128), (575, 103), (640, 104), (860, 132), (905, 150), (938, 195),
        (942, 300), (905, 306), (850, 298), (850, 232), (832, 200), (800, 188), (632, 167), (592, 172),
        (572, 195), (568, 262)]
VAO = [(572, 262), (574, 205), (590, 182), (632, 172), (800, 193), (830, 205), (846, 232), (846, 292)]

ROSA, ROSA_ESCURO, OURO = (245, 43, 135), (170, 13, 87), (239, 200, 121)
TELA = 1024  # tamanho de trabalho; as saídas são reduções dele


def recortar_maleta():
    foto = Image.open(RAIZ / "image-assets" / "tela-home.PNG").convert("RGB").crop(REGIAO)
    grande = foto.resize((foto.width * ESCALA, foto.height * ESCALA), Image.LANCZOS)
    grande = grande.filter(ImageFilter.UnsharpMask(radius=4, percent=70, threshold=2))
    # Máscara em dobro de resolução para a borda sair suave.
    mascara = Image.new("L", (grande.width * 2, grande.height * 2), 0)
    desenho = ImageDraw.Draw(mascara)
    dobro = lambda pontos: [(x * 2, y * 2) for x, y in pontos]
    desenho.polygon(dobro(CORPO), fill=255)
    desenho.polygon(dobro(ALCA), fill=255)
    desenho.polygon(dobro(VAO), fill=0)
    maleta = grande.convert("RGBA")
    maleta.putalpha(mascara.resize(grande.size, Image.LANCZOS))
    return maleta.crop(maleta.getchannel("A").getbbox())


def degrade_radial(centro, raio, dentro, fora):
    """Fundo que ocupa o quadrado inteiro."""
    passo = 256
    base = Image.new("RGB", (passo, passo))
    px = base.load()
    for y in range(passo):
        for x in range(passo):
            t = min(1.0, math.hypot(x / passo - centro[0], y / passo - centro[1]) / raio)
            px[x, y] = tuple(round(a + (b - a) * t) for a, b in zip(dentro, fora))
    return base.resize((TELA, TELA), Image.BICUBIC)


def fita(altura, espessura, amplitude):
    """Faixa ondulada de lado a lado, em frações do quadrado."""
    def onda(deslocamento):
        return [(x, (altura + deslocamento + amplitude * math.sin(x / TELA * math.pi * 1.7 + 0.5)) * TELA)
                for x in range(-8, TELA + 9, 8)]

    camada = Image.new("RGBA", (TELA, TELA), (0, 0, 0, 0))
    desenho = ImageDraw.Draw(camada)
    desenho.polygon(onda(0) + onda(espessura)[::-1], fill=ROSA + (255,))
    desenho.polygon(onda(espessura * 0.62) + onda(espessura)[::-1], fill=ROSA_ESCURO + (255,))
    desenho.line(onda(0), fill=OURO + (255,), width=round(TELA * 0.018), joint="curve")
    desenho.line(onda(espessura), fill=OURO + (255,), width=round(TELA * 0.012), joint="curve")
    return camada


def compor(maleta, largura, espessura=0.115):
    """`largura`: fração do quadrado ocupada pela maleta."""
    icone = degrade_radial((0.5, 0.42), 0.72, (124, 62, 36), (36, 15, 11)).convert("RGBA")

    # Brilho rosa atrás da maleta.
    brilho = Image.new("L", (TELA, TELA), 0)
    ImageDraw.Draw(brilho).ellipse((TELA * 0.16, TELA * 0.2, TELA * 0.84, TELA * 0.8), fill=120)
    brilho = brilho.filter(ImageFilter.GaussianBlur(TELA * 0.09))
    icone.paste(Image.new("RGBA", (TELA, TELA), ROSA + (255,)), (0, 0), brilho)

    w = round(TELA * largura)
    h = round(w * maleta.height / maleta.width)
    peca = maleta.resize((w, h), Image.LANCZOS)
    x, y = (TELA - w) // 2, (TELA - h) // 2 - round(TELA * 0.012)

    sombra = Image.new("L", (TELA, TELA), 0)
    sombra.paste(peca.getchannel("A").point(lambda a: a * 150 // 255), (x, y + round(TELA * 0.03)))
    sombra = sombra.filter(ImageFilter.GaussianBlur(TELA * 0.025))
    icone.paste(Image.new("RGBA", (TELA, TELA), (15, 4, 3, 255)), (0, 0), sombra)

    icone.alpha_composite(peca, (x, y))
    # A fita passa pela base da maleta, encobrindo o que a abertura escondia.
    base = (y + h) / TELA
    icone.alpha_composite(fita(base - 0.052, espessura, 0.026))
    return icone.convert("RGB")


def main():
    SAIDA.mkdir(parents=True, exist_ok=True)
    maleta = recortar_maleta()

    normal = compor(maleta, 0.80)
    # Maskable: o sistema pode cortar até um círculo de 80% do lado; a maleta
    # inteira precisa caber nele.
    mascaravel = compor(maleta, 0.63)
    pequeno = compor(maleta, 0.90, espessura=0.15)

    def salvar(imagem, nome, lado):
        imagem.resize((lado, lado), Image.LANCZOS).save(SAIDA / nome, "PNG", optimize=True)
        print(f"icons/{nome}: {lado}×{lado}")

    for lado in (192, 512):
        salvar(normal, f"icon-{lado}.png", lado)
        salvar(mascaravel, f"icon-maskable-{lado}.png", lado)
    salvar(normal, "apple-touch-icon.png", 180)
    salvar(pequeno, "favicon-32.png", 32)
    pequeno.resize((48, 48), Image.LANCZOS).save(SAIDA / "favicon.ico", sizes=[(16, 16), (32, 32), (48, 48)])
    print("icons/favicon.ico: 16, 32 e 48")


if __name__ == "__main__":
    main()
