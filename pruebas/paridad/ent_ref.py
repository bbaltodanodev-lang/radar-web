"""Referencia en Python del ent de Radar Pro (P3 de spec-radar-pro.md, §11.3 T1 paso 10).

Ejecuta los casos de pruebas/paridad/casos_ent.json con el código real del monitor y escribe el resultado en JSON:
- monitor/diseno/generar_ejemplos.py: construir_ent, fase_de, Historial, redondear_ent, sanear_json, _cifras y
  _redondeo (la referencia de §3.4 de la v2);
- monitor/monitor_v2.py: resumir_jupiter, resumir_par, num, limpiar, epoca_iso, mapear_shield, sigma_de_velas y lo
  que hacen con `vivo` HiloPrecios.aplicar (precio, moneda quieta y arranque), HiloDatos.t_stats (search) y
  HiloDatos.t_dex (DexScreener). Las dos piezas de Monitor que no se pueden llamar sin red (_ficha_info y la lista de
  _ficha_velas) están copiadas abajo tal cual.
pruebas/paridad/ent.test.mjs hace lo mismo con web/nucleo/*.js y compara campo a campo.

Uso, desde radar-web/:
    python -X utf8 -I -B pruebas/paridad/ent_ref.py > %TEMP%\\ent_ref.json
    python -X utf8 -I -B pruebas/paridad/ent_ref.py --salida pruebas/datos/paridad/ent_ref.json   (la foto del repo)

No escribe nada en monitor/: sys.dont_write_bytecode = True antes de importar (ningún __pycache__) y sin red
(pedir_respuesta y CLIENTE se cambian por versiones que solo devuelven los fixtures de pruebas/datos/). Si no
encuentra monitor/ (por ejemplo en CI), sale con 3. La carpeta del monitor se puede cambiar con RADAR_MONITOR.
"""
import sys

sys.dont_write_bytecode = True          # antes de importar nada del monitor: no se escribe ningún .pyc

import argparse  # noqa: E402
import copy  # noqa: E402
import json  # noqa: E402
import math  # noqa: E402
import os  # noqa: E402
import types  # noqa: E402
from pathlib import Path  # noqa: E402

AQUI = Path(__file__).resolve().parent
RAIZ = AQUI.parents[1]                                   # radar-web
DATOS = RAIZ / "pruebas" / "datos"
MONITOR = Path(os.environ.get("RADAR_MONITOR") or (RAIZ.parent / "monitor"))
SOL = "So11111111111111111111111111111111111111112"


def importar():
    diseno = MONITOR / "diseno"
    if not (diseno / "generar_ejemplos.py").is_file() or not (MONITOR / "monitor_v2.py").is_file():
        print(f"ent_ref: no encuentro {diseno / 'generar_ejemplos.py'} ni {MONITOR / 'monitor_v2.py'}", file=sys.stderr)
        sys.exit(3)
    sys.path.insert(0, str(diseno))
    sys.path.insert(0, str(MONITOR))
    import generar_ejemplos as G  # noqa: E402
    import monitor_v2 as M2  # noqa: E402
    return G, M2


G, M2 = importar()


# ------------------------------------------------------------------ sin red
class SinRed:
    def pedir(self, url, *args, **kwargs):
        raise RuntimeError(f"ent_ref: no hay red ({url})")


PREPARADA = []      # la respuesta que devolverá la próxima petición (la pone cada paso)
RELOJ = [0.0]       # lo que devuelve M2.ahora() (resumir_par)


def pedir_falso(url, *args, **kwargs):
    if not PREPARADA:
        raise RuntimeError(f"ent_ref: petición inesperada: {url}")
    return PREPARADA.pop()


def preparar(cuerpo, t1, cabeceras=None):
    PREPARADA.clear()
    PREPARADA.append(M2.Respuesta(200, json.dumps(cuerpo).encode("utf-8"), cabeceras or {}, t1, t1, ""))


M2.CLIENTE = SinRed()
M2.pedir_respuesta = pedir_falso
M2.ahora = lambda: RELOJ[0]


# ------------------------------------------------------------------ copias de Monitor (monitor_v2.py)
def resumir_gt_info(datos, t):
    """Monitor._ficha_info a partir de la respuesta de GT tokens/{c}/info (copia de sus líneas de cálculo)."""
    info = ((datos.get("data") or {}).get("attributes") or {}) if isinstance(datos, dict) else {}
    info = info if isinstance(info, dict) else {}
    holders = info.get("holders") if isinstance(info.get("holders"), dict) else {}
    reparto = holders.get("distribution_percentage") if isinstance(holders.get("distribution_percentage"),
                                                                   dict) else {}

    def si_no(v):
        v = str(v or "").strip().lower()
        return v if v in ("yes", "no") else None

    cuenta = M2.num(holders.get("count"))
    return {"t": t, "holders": int(cuenta) if cuenta is not None else None, "top10": M2.num(reparto.get("top_10")),
            "mint": si_no(info.get("mint_authority")), "freeze": si_no(info.get("freeze_authority")),
            "honeypot": si_no(info.get("is_honeypot")),
            "web": [w for w in (info.get("websites") or []) if isinstance(w, str) and w.startswith("https://")][:2]
            if isinstance(info.get("websites"), list) else [],
            "twitter": M2.limpiar(info.get("twitter_handle"), 40)}


def puntos_velas(lista):
    """Monitor._ficha_velas: los puntos [ts, o, h, l, c] de la lista ohlcv (copia de sus líneas de cálculo)."""
    num = M2.num
    por_ts = {}
    for v in lista if isinstance(lista, list) else []:
        if not isinstance(v, list) or len(v) < 5:
            continue
        ts, cierre = num(v[0]), num(v[4])
        if ts is None or cierre is None or cierre <= 0:
            continue
        por_ts[int(ts)] = [int(ts), num(v[1]), num(v[2]), num(v[3]), cierre]
    return [por_ts[k] for k in sorted(por_ts)][-60:]


# ------------------------------------------------------------------ casos
def leer(nombre):
    return json.loads((DATOS / nombre).read_text(encoding="utf-8"))


def revivir(v):
    """«NaN», «Infinity» y «-Infinity» (texto en casos_ent.json) vuelven a ser números."""
    if isinstance(v, str) and v in ("NaN", "Infinity", "-Infinity"):
        return float(v)
    if isinstance(v, list):
        return [revivir(x) for x in v]
    if isinstance(v, dict):
        return {k: revivir(x) for k, x in v.items()}
    return v


def lista_velas(fuente, corrimiento):
    datos = leer(fuente)
    lista = ((datos.get("data") or {}).get("attributes") or {}).get("ohlcv_list") or []
    return [[v[0] + corrimiento] + list(v[1:]) if isinstance(v, list) and v else v for v in lista]


def pasadas(paso):
    """Las respuestas de price v3 sintéticas del paso (igual que pasadas() de ent.test.mjs): un paseo aleatorio con
    un generador MINSTD (enteros exactos), huecos cuando (k + i) % 11 == 0 y monedas quietas (mismo blockId)."""
    fx = leer(paso["fuente"])
    estado = [paso["semilla"]]

    def siguiente():
        estado[0] = (48271 * estado[0]) % 2147483647
        return estado[0]

    mints, quietas = paso["mints"], set(paso["quietas"])
    precios = {m: fx[m]["usdPrice"] for m in mints}
    sol_p, sol_c24 = paso["sol"]
    for k in range(paso["n"]):
        t1 = paso["t0"] + k * paso["cada"]
        slot = paso["slot_ref"] + math.floor((t1 - paso["t_ref"]) / 0.4)
        datos = {}
        sol_p = sol_p * (1 + (siguiente() % 201 - 100) / 10000)
        datos[SOL] = {"usdPrice": sol_p, "blockId": slot - 20, "priceChange24h": sol_c24}
        for i, m in enumerate(mints):
            if (k + i) % 11 == 0:
                continue                                   # hueco: Jupiter no la manda en esta pasada
            if m in quietas:
                datos[m] = {"usdPrice": fx[m]["usdPrice"], "blockId": fx[m]["blockId"],
                            "priceChange24h": fx[m].get("priceChange24h")}
                continue
            precios[m] = precios[m] * (1 + (siguiente() % 201 - 100) / 10000)
            datos[m] = {"usdPrice": precios[m], "blockId": slot - (3 + 5 * (i % 7)),
                        "priceChange24h": fx[m].get("priceChange24h")}
        yield t1, datos


def correr(caso):
    vivo = M2.Vivo()
    hist = vivo.historial

    def recalcular_en(t):
        def recalcular(mints):
            for x in mints:
                vivo.ents[x] = vivo.construir_ent(x, t)
        return recalcular

    def aplicar_precios(datos, t1):
        M2.HiloPrecios.aplicar(types.SimpleNamespace(m=types.SimpleNamespace(vivo=vivo, cfg_decision={})), datos, t1)

    for paso in caso["pasos"]:
        tipo = paso["tipo"]
        if tipo == "slot":
            vivo.slots.append((paso["slot"], paso["t"]))
        elif tipo == "search":
            tokens = copy.deepcopy(leer(paso["fuente"]))
            for token in tokens:
                if isinstance(token, dict) and token.get("id") in (paso.get("ajustes") or {}):
                    token.update(paso["ajustes"][token["id"]])
            preparar(tokens, paso["t1"])
            falso = types.SimpleNamespace(m=types.SimpleNamespace(vivo=vivo), rastreados=lambda: list(paso["mints"]),
                                          prioridad_stats=lambda: (3, 1.0), TIEMPO_RED_S=5.0, t_stats_ok=None,
                                          recalcular=recalcular_en(paso["t1"]))
            M2.HiloDatos.t_stats(falso)
        elif tipo == "dex":
            RELOJ[0] = paso["t1"]
            preparar(leer(paso["fuente"]), paso["t1"], {"age": paso["age"]})
            falso = types.SimpleNamespace(m=types.SimpleNamespace(vivo=vivo, t_dex_ok=None),
                                          rastreados=lambda: list(paso["mints"]), dex_cursor=0, dex_inicio=None,
                                          cada=lambda tarea: 30.0, TIEMPO_RED_S=5.0,
                                          recalcular=recalcular_en(paso["t1"]))
            M2.HiloDatos.t_dex(falso)
        elif tipo == "precios":
            aplicar_precios(leer(paso["fuente"]), paso["t1"])
        elif tipo == "pasadas":
            for t1, datos in pasadas(paso):
                aplicar_precios(datos, t1)
        elif tipo in ("shield", "shield_avisos"):
            avisos = leer(paso["fuente"])["warnings"] if tipo == "shield" else revivir(paso["avisos"])
            for x in paso["mints"]:
                graves, info = M2.mapear_shield(avisos.get(x) or [])
                vivo.shield[x] = {"t": paso["t"], "graves": graves, "info": info}
            recalcular_en(paso["t"])(paso["mints"])
        elif tipo == "gt_info":
            vivo.gt_info[paso["mint"]] = resumir_gt_info(leer(paso["fuente"]), paso["t"])
            recalcular_en(paso["t"])([paso["mint"]])
        elif tipo == "velas":
            puntos = puntos_velas(lista_velas(paso["fuente"], paso["corrimiento"]))
            if puntos:
                vivo.velas[paso["mint"]] = {"t": paso["t"], "puntos": puntos,
                                            "sigma_h": M2.sigma_de_velas(puntos, paso["t"])}
                recalcular_en(paso["t"])([paso["mint"]])
        elif tipo == "inyectar":
            valor = revivir(copy.deepcopy(paso["valor"]))
            if paso["mapa"] == "precios" and isinstance(valor, list):
                valor = tuple(valor)
            getattr(vivo, paso["mapa"])[paso["mint"]] = valor
        elif tipo == "sol":
            valor = revivir(copy.deepcopy(paso["valor"]))
            vivo.sol = tuple(valor) if isinstance(valor, list) else valor
        else:
            raise ValueError(f"paso desconocido: {tipo}")

    ahora, precio_si = caso["ahora"], caso["precio_si"]
    final = hist if caso["historial_final"] == "vivo" else G.Historial()
    s = {"ents": {}, "publicables": {}, "jup": {}, "dex": {}, "precios": {}, "shield": {}, "gt_info": {}, "velas": {},
         "historial": {}}
    for m in caso["mints"]:
        ent = G.construir_ent(vivo, final, m, ahora, precio_si)
        s["ents"][m] = ent
        s["publicables"][m] = G.redondear_ent(ent)
        for clave in ("jup", "dex", "shield", "gt_info"):
            if m in getattr(vivo, clave):
                s[clave][m] = getattr(vivo, clave)[m]
        if m in vivo.precios:
            p = vivo.precios[m]
            s["precios"][m] = list(p) if isinstance(p, tuple) else p
        if m in vivo.velas:
            v = vivo.velas[m]
            s["velas"][m] = {"t": v.get("t"), "n": len(v.get("puntos") or []), "sigma_h": v.get("sigma_h")} \
                if isinstance(v, dict) else v
        serie = hist.series.get(m)
        if serie:
            s["historial"][m] = {"n": len(serie), "primero": list(serie[0]), "ultimo": list(serie[-1]),
                                 "p60": hist.precio_hace(m, 60, ahora), "p300": hist.precio_hace(m, 300, ahora),
                                 "p3600": hist.precio_hace(m, 3600, ahora), "sigma": hist.sigma_h(m, ahora),
                                 "spark": hist.spark(m, ahora)}
    s["sol"] = list(vivo.sol) if isinstance(vivo.sol, tuple) else vivo.sol
    s["slots"] = [list(x) for x in vivo.slots]
    s["slot_ahora"] = vivo.slot_ahora(ahora)
    return s


def funciones(f):
    def intentar(fn, *args):
        try:
            r = fn(*args)
            return list(r) if isinstance(r, tuple) else r
        except Exception as e:  # noqa: BLE001 - se apunta el tipo de error, como en Python
            return {"error": type(e).__name__}

    s = {"num": [M2.num(x) for x in f["num"]],
         "epoca": [intentar(M2.epoca_iso, x) for x in f["epoca"]],
         "limpiar": [M2.limpiar(t, n) for t, n in f["limpiar"]],
         "fase": [intentar(G.fase_de, d, j) for d, j in f["fase"]],
         "shield": [intentar(M2.mapear_shield, x) for x in f["shield"]]}
    rj = f["resumir_jupiter"]
    s["resumir_jupiter"] = [intentar(M2.resumir_jupiter, tok, rj["t"])
                            for fuente in rj["fuentes"] for tok in leer(fuente) if isinstance(tok, dict)]
    rp = f["resumir_par"]
    RELOJ[0] = rp["ahora"]
    s["resumir_par"] = [intentar(M2.resumir_par, par) for fuente in rp["fuentes"] for par in leer(fuente)]
    gi = f["gt_info"]
    s["gt_info"] = [resumir_gt_info(leer(fuente), gi["t"]) for fuente in gi["fuentes"]]
    s["velas"] = []
    for fuente, t in f["velas"]:
        lista = lista_velas(fuente, 0)
        puntos = puntos_velas(lista)
        s["velas"].append({"n": len(puntos), "primero": puntos[0] if puntos else None,
                           "ultimo": puntos[-1] if puntos else None, "sigma": M2.sigma_de_velas(puntos, t),
                           "sigma_todas": M2.sigma_de_velas(lista, t)})
    s["redondeo"] = {"cifras": [G._cifras(v) for v in f["redondeo"]],
                     **{f"r{n}": [G._redondeo(v, n) for v in f["redondeo"]] for n in (1, 2, 4, 6)}}
    return s


def main():
    opciones = argparse.ArgumentParser(description="Referencia en Python del ent (P3)")
    opciones.add_argument("--salida", help="archivo donde escribir el JSON (por defecto, la salida estándar)")
    args = opciones.parse_args()
    casos = json.loads((AQUI / "casos_ent.json").read_text(encoding="utf-8"))
    salida = {"v": 1, "python": sys.version.split()[0],
              "casos": {c["id"]: correr(c) for c in casos["casos"]},
              "funciones": funciones(casos["funciones"])}
    texto = json.dumps(G.sanear_json(salida), ensure_ascii=False, allow_nan=False, separators=(",", ":"))
    if args.salida:
        destino = Path(args.salida)
        destino.parent.mkdir(parents=True, exist_ok=True)
        destino.write_bytes((texto + "\n").encode("utf-8"))
    else:
        sys.stdout.write(texto + "\n")
    return 0


if __name__ == "__main__":
    sys.exit(main())
