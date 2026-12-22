"""
Noun paradigm detection shared by build_word_bank_morphodita.py and add-word.py.

One function, ``detect_paradigm``, decides which of the 14 model nouns a lemma
follows from its gender, animacy, nominative singular and genitive singular
(falling back to the plural for pluralia tantum, and to the ending alone when
no forms are known). The endings that matter:

    feminine    -a → žena; -e/-ě → růže;
                consonant: gen -i → kost, gen -e/-ě → píseň
    masc. anim. -e → soudce; -a → předseda;
                soft stem (gen -e/-ě) → muž; else pán
    masc. inan. soft stem (gen -e/-ě) → stroj; else hrad
    neuter      gen -ete/-ěte → kuře; -í → stavení; -e/-ě → moře; -o → město

It is a guess for a human to confirm, not an authority: the audited
``paradigm`` in word_bank.json always wins over it (see ``--take-meta``).
"""

from __future__ import annotations

from typing import Optional, Sequence

PARADIGMS = (
    "hrad",
    "pán",
    "muž",
    "stroj",
    "soudce",
    "předseda",
    "žena",
    "růže",
    "píseň",
    "kost",
    "město",
    "moře",
    "kuře",
    "stavení",
)

# Consonants that always close a soft stem. Used only when no genitive is
# known; with a genitive the ending (-e/-ě vs -u/-a) decides, which also
# catches soft stems hidden behind an ambiguous consonant (přítel → přítele,
# král → krále, pytel → pytle, vítěz → vítěze).
SOFT_CONSONANTS = frozenset("žščřťďňjc")

_VOWELS = frozenset("aáeéěiíoóuúůyý")


def _form(forms: Optional[Sequence[str]], index: int) -> str:
    if forms is None or len(forms) <= index:
        return ""
    return (forms[index] or "").lower()


def _ends_e(form: str) -> bool:
    return form.endswith(("e", "ě"))


def _masculine(nom: str, gen: str, animate: bool) -> str:
    if animate and _ends_e(nom):
        return "soudce"
    if animate and nom.endswith("a"):
        return "předseda"
    if gen:
        soft = _ends_e(gen)
    else:
        soft = nom[-1:] in SOFT_CONSONANTS or (animate and nom.endswith("tel"))
    if animate:
        return "muž" if soft else "pán"
    return "stroj" if soft else "hrad"


def _feminine(nom: str, gen: str) -> str:
    if nom.endswith("a"):
        return "žena"
    if _ends_e(nom):
        return "růže"
    if nom[-1:] in _VOWELS:
        # paní and other vowel-final oddities fit nothing; nearest is růže.
        return "růže"
    if gen.endswith("i"):
        return "kost"
    if _ends_e(gen):
        return "píseň"
    return "kost"


def _neuter(nom: str, gen: str) -> str:
    if gen.endswith(("ete", "ěte")):
        return "kuře"
    if nom.endswith("í"):
        return "stavení"
    if _ends_e(nom):
        return "moře"
    return "město"


def _plural_only(gender: str, animate: bool, pl: Sequence[str]) -> str:
    """Pluralia tantum: decide from nom pl and gen pl."""
    nom = _form(pl, 0)
    if gender == "f":
        if nom.endswith("y"):
            return "žena"  # kalhoty, noviny
        if nom.endswith("i"):
            return "kost"  # děti
        return "růže"  # housle, dveře
    if gender == "n":
        if nom.endswith("a"):
            return "město"  # ústa, vrata
        if nom.endswith("í"):
            return "stavení"
        return "moře"
    if animate:
        return "pán"  # lidé
    return "stroj" if _ends_e(nom) else "hrad"  # peníze vs. šaty


def detect_paradigm(
    lemma: str,
    gender: str,
    animate: bool,
    sg: Optional[Sequence[str]] = None,
    pl: Optional[Sequence[str]] = None,
) -> str:
    """Best-guess paradigm for a noun.

    ``sg`` / ``pl`` are the seven case forms (nom, gen, dat, acc, voc, loc,
    ins); either may be omitted or empty. Only nom sg, gen sg, nom pl and
    gen pl are read.
    """
    has_sg = sg is not None and any(sg)
    has_pl = pl is not None and any(pl)
    if not has_sg and has_pl and pl is not None:
        return _plural_only(gender, animate, pl)

    nom = _form(sg, 0) or lemma.lower()
    gen = _form(sg, 1)

    if gender == "m":
        return _masculine(nom, gen, animate)
    if gender == "f":
        return _feminine(nom, gen)
    if gender == "n":
        return _neuter(nom, gen)

    # Unknown gender: guess from the ending alone.
    if nom.endswith("a"):
        return "žena"
    if nom.endswith("o"):
        return "město"
    if _ends_e(nom):
        return "růže"
    if nom.endswith("í"):
        return "stavení"
    return "hrad"
