"""Only summaries from the third-party clock study are distributed."""
from common import OUT,load,summarize
from dfl_retime import HZ,TAG,JOINS
from matchers import describe


def pooled(rows):
    out={k:sum(r[k]for r in rows)for k in ("both","utcOnly","alignedOnly","neither")}
    for label in ("utc","aligned"):
        metrics=[x[label]for x in rows]
        q=summarize(metrics)
        assert q["tp"]==out["both"]+out[label+"Only"]
        if "byWindow"in metrics[0]:
            q.update({k:sum(x[k]for x in metrics)for k in JOINS})
            q["byWindow"]={k:sum(x["byWindow"][k]for x in metrics)for k in metrics[0]["byWindow"]}
            assert q["tp"]==q["byWindow"]["600"]
        out[label]=q
    assert out["utc"]["ref"]==out["aligned"]["ref"]==sum(out[k]for k in ("both","utcOnly","alignedOnly","neither"))
    return out


def stats(key,games):
    shifts=[n for r in games for n in r["shifts"]]
    ranges=[d for r in games for d in r["distances"]]
    byRate={str(hz):{part:pooled([g["byRate"][str(hz)][part]for g in games])
             for part in ("all","later")}for hz in HZ}
    return dict(key=key,games=len(games),direct=all(g["direct"]for g in games),
                original=sum(x["original"]for x in games),missing=sum(x["missing"]for x in games),
                shift=describe(shifts),over600=sum(abs(t)>.6 for t in shifts),
                distance=[describe([p[i]for p in ranges])for i in (0,1)],byRate=byRate)


def collect():
    rows=[load(p)for p in sorted((OUT/TAG).glob("*.json"))]
    direct=[x for x in rows if x["direct"]]
    assert len(rows)==7 and len(direct)==6
    assert sum(r["original"]for r in direct)==4006
    return {"all":stats("all",rows),"direct":stats("direct",direct),
            "games":[stats(r["key"],[r])for r in rows]}


def export(pack):
    for g in pack["games"]:
        for hz,x in g["byRate"].items():
            lead=dict(key=g["key"],hz=int(hz),direct_utc=g["direct"],original=g["original"],missing=g["missing"],
                      median_abs_shift_s=g["shift"]["medianAbs"],p90_abs_shift_s=g["shift"]["p90Abs"],
                      outside_600ms=g["over600"],position_pairs=g["distance"][0]["n"],
                      median_m_utc=g["distance"][0]["medianAbs"],median_m_elastic=g["distance"][1]["medianAbs"])
            for section,out in x.items():
                row={**lead,"period":section,"reference":out["utc"]["ref"],"calls":out["utc"]["pred"]}
                row.update({k:out[k]for k in ("both","utcOnly","alignedOnly","neither")})
                for c in ("utc","aligned"):
                    q=out[c]
                    row.update({f"{c}_{k}":q[k]for k in ("tp","precision","recall","f1",*JOINS)if k in q})
                    row.update({f"{c}_at_{k}ms":v for k,v in q.get("byWindow",{}).items()})
                yield row

