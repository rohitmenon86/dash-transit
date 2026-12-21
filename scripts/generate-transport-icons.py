"""Generate DASH's original transport pictograms as transparent PNGs.

Requires Pillow only when regenerating the assets; DASH itself has no Python
runtime dependency.
"""
from pathlib import Path
from PIL import Image, ImageDraw, ImageFont

SCALE = 3
SIZE = 48
OUTPUT = Path(__file__).resolve().parents[1] / "icons"
DARK = "#2c001e"
WHITE = "#fff8f1"


def canvas():
    """Create a transparent image and scaled drawing helpers."""
    image = Image.new("RGBA", (SIZE * SCALE, SIZE * SCALE))
    draw = ImageDraw.Draw(image)

    def xy(box):
        return tuple(round(p * SCALE) for p in box)

    def rect(box, fill, radius=0, outline=None, width=1):
        draw.rounded_rectangle(xy(box), radius * SCALE, fill, outline, width * SCALE)

    def ell(box, fill, outline=None):
        draw.ellipse(xy(box), fill, outline, SCALE)

    def line(points, fill, width=2):
        draw.line(xy(points), fill=fill, width=round(width * SCALE), joint="curve")

    def arc(box, start, end, fill, width=4):
        draw.arc(xy(box), start=start, end=end, fill=fill, width=round(width * SCALE))

    return image, rect, ell, line, arc


def bus():
    """Front-facing red double-decker, with mirrors and two windscreens."""
    image, rect, ell, line, _ = canvas()
    red = "#c7352b"
    # Tall bus body, visible front mirrors and tyres.
    rect((8, 3, 40, 43), red, 6, DARK, 2)
    rect((2, 20, 7, 27), DARK, 2)
    rect((41, 20, 46, 27), DARK, 2)
    line((6, 24, 9, 24), DARK, 2)
    line((39, 24, 42, 24), DARK, 2)
    # Upper deck panorama and a small electronic destination display.
    rect((12, 7, 36, 18), "#f4e9e9", 3, DARK, 1)
    line((24, 8, 24, 17), DARK, 1.5)
    rect((15, 20, 33, 23), DARK, 1)
    line((18, 21.5, 29, 21.5), "#ffd361", 1)
    # Lower driver's windscreen, steering wheel, lights and bumper.
    rect((11, 25, 37, 34), "#e8dce2", 3, DARK, 1)
    ell((14, 29, 20, 33), "#5e2750")
    ell((11, 36, 16, 40), "#fff5c4")
    ell((32, 36, 37, 40), "#fff5c4")
    rect((10, 41, 38, 44), DARK, 2)
    rect((11, 42, 17, 47), DARK, 2)
    rect((31, 42, 37, 47), DARK, 2)
    return image


def tram():
    """Teal rail tram with a diamond overhead pantograph."""
    image, rect, ell, line, _ = canvas()
    line((12, 4, 36, 4), DARK, 2)
    line((24, 5, 17, 10, 24, 15, 31, 10, 24, 5), DARK, 2)
    rect((5, 15, 43, 38), "#27836d", 5, DARK, 2)
    for x in (9, 21, 33):
        rect((x, 19, x + 7, 29), WHITE, 1)
    rect((7, 33, 41, 36), "#d8ede4", 1)
    for x in (13, 35):
        ell((x - 4, 34, x + 4, 42), DARK)
    line((5, 43, 43, 43), DARK, 2)
    return image


def urban_rail(letter):
    """Blue U-Bahn and green S-Bahn signs, legible at small sizes."""
    image, rect, ell, line, arc = canvas()
    if letter == "U":
        rect((3, 3, 45, 45), "#1465ba", 7)
    else:
        ell((3, 3, 45, 45), "#168448")
    draw = ImageDraw.Draw(image)
    font = ImageFont.truetype("DejaVuSans-Bold.ttf", 33 * SCALE)
    left, top, right, bottom = draw.textbbox((0, 0), letter, font=font)
    draw.text(((SIZE * SCALE - (right - left)) / 2 - left,
               (SIZE * SCALE - (bottom - top)) / 2 - top),
              letter, font=font, fill=WHITE)
    return image


def train():
    """Aubergine steam locomotive with smokestack, boiler and large wheels."""
    image, rect, ell, line, _ = canvas()
    ell((26, 3, 35, 10), "#d8cdd5")
    ell((34, 1, 44, 8), "#e7dce4")
    rect((7, 13, 20, 34), "#772953", 2, DARK, 2)
    rect((10, 16, 17, 23), WHITE, 1)
    rect((17, 21, 41, 34), "#772953", 6, DARK, 2)
    rect((33, 10, 39, 22), DARK, 1)
    rect((31, 9, 41, 12), DARK, 1)
    rect((4, 33, 44, 37), DARK, 1)
    for x,r in ((12, 6), (25, 6), (38, 4)):
        ell((x-r, 37-r+2, x+r, 37+r+2), DARK)
        ell((x-2, 37, x+2, 41), "#e95420")
    line((3, 46, 45, 46), DARK, 2)
    return image


def main():
    """Write all five original pictograms."""
    OUTPUT.mkdir(exist_ok=True)
    for name, image in {
        "bus": bus(), "tram": tram(), "subway": urban_rail("U"),
        "suburban": urban_rail("S"), "train": train(),
    }.items():
        image.save(OUTPUT / f"{name}.png")


if __name__ == "__main__":
    main()
