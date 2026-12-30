"""Separate positional inputs, frame-level phases and physical summaries in the WCSF release."""
from __future__ import annotations

import csv
import shutil
import tempfile
import zipfile
import duckdb
import numpy as np

from common import RAW,CACHE,OUT,HERE,save,guard,file_hash

D=RAW/"groningen"
BOX=CACHE/"groningen"
INDEX=BOX/"timeline.npz"
MARKS=BOX/"reference.npz"
KPI=BOX/"kpi.json"
QUALITY=OUT/"groningen-index.json"


def unpack(db):
    # Stream only the named CSV. Never unpack ZIP member paths to the workspace.
    for half,label in enumerate(("FIRST","SECOND"),1):
        name="positions_"+label+"_HALF.csv"
        with zipfile.ZipFile(D/(name+".zip"))as z,tempfile.NamedTemporaryFile(suffix=".csv",dir=BOX)as tmp:
            with z.open(name)as src:
                shutil.copyfileobj(src,tmp)
            tmp.flush()
            db.execute(f"""create table p{half} as select {half} half_no,
                group_id team,player_id id,timestamp_ms t,x,y,x_ball bx,y_ball by_,
                speed,AliveFlag alive,PossessionFlag poss,team_game_phase phase
                from read_csv(?,header=true,sample_size=-1)""",[tmp.name])
    db.execute("create table raw as select * from p1 union all select * from p2")
    db.execute("create table cent as select * from read_csv(?,header=true,nullstr='null')",[str(D/"centroid_positions.csv")])


def centroid_check(db):
    rows,ticks,unique,empty=db.execute("""select count(*),count(distinct timestamp_ms),
        count(distinct (timestamp_ms,group_id,line)),count_if(centroid_x is null or centroid_y is null)from cent""").fetchone()
    assert rows==unique==8*ticks
    result=db.execute("""with ranked as (
        select team,t,x,y,row_number()over(partition by team,t order by x,id) n,
               count(*)over(partition by team,t) players from raw
      ), recomputed as (
        select team,t,case when n=1 then 'GK' when n<=5 then 'DEF' when n<=8 then 'MID' else 'ATT' end unit,
               avg(x) cx,avg(y) cy from ranked where players=11 group by 1,2,3
      ), both_rows as (
        select team,t,unit, sqrt((cx-centroid_x)^2+(cy-centroid_y)^2) as gap
        from recomputed join cent on timestamp_ms=t and group_id=team and line=unit
      ) select count(*),count(gap),count_if(gap<=.01),count_if(gap<=1),round(median(gap),8),round(quantile_cont(gap,.95),8)
        from both_rows""").fetchone()
    return dict(rows=rows,ticks=ticks,empty=empty,
                **dict(zip(("common","comparable","oneCm","oneM","medianM","p95M"),result,strict=True)))


def read_table(team):
    path=D/("home.csv"if team==1 else "away.csv")
    with path.open(encoding="utf-8-sig",newline="")as f:
        rows=list(csv.reader(f,delimiter=";"))
    assert {len(r)for r in rows}=={48}
    assert rows[0][45:]==["total","total","METRIC"]
    assert rows[1][45:47]==["Match Totals (m)","Avg. Distance/Min (m)"]
    assert set(rows[1][1:45:2])=={"Distance (m)"}
    assert set(rows[1][2:45:2])=={"Distance/Min (m)"}
    keys={"Gross Distance (Total)":"gross","Net Distance (Total)":"net","Gross Distance (0 - 7.0 km/h)":"walking"}
    people={}
    for r in rows[3:]:
        name=keys.get(r[-1].strip())
        if not name:
            continue
        key=r[0]
        person=people.setdefault(key,dict(team=team))
        assert name not in person
        # 45.1 and 90.1 are empty trailing bins.
        assert not float(r[21])and not float(r[43])
        col=[]
        for h in (0,1):
            for i in range(10):
                j=1+(h*11+i)*2
                expected=str(h*45+5*(i+1))if i<9 else str(45*(h+1))+".05"
                assert rows[0][j+1]==expected
                exact=rows[0][j]==expected
                assert exact or (j==1 and team==2 and rows[0][j]=="MINUTE")
                col.append(dict(label=expected,valid=exact,metres=float(r[j])))
        person[name]=dict(metres=float(r[-3]),windows=col)
    assert all(set(x)=={"team","gross","net","walking"}for x in people.values())
    return people


def extract(db):
    checks=db.execute("""select count(*),count(distinct (t,id)),count(distinct t),count(distinct (team,id)),
        count_if(team not in (1,2)),count_if(phase not in (2,3,4,5,6))from raw""").fetchone()
    assert checks==(1262231,1262231,57374,27,0,0)
    clocks=db.execute("""select t,min(half_no)half_no,max(half_no)last_half,count(*)n,
        mode(alive)live,mode(poss)possession,count(distinct alive)n_live,count(distinct poss)n_poss,
        min(phase)filter(where team=1)home,min(phase)filter(where team=2)away,
        max(phase)filter(where team=1)high1,max(phase)filter(where team=2)high2,
        min(if(team=1,bx,-bx))bx,min(if(team=1,by_,-by_))by_,
        count(distinct if(team=1,bx,-bx))nx,count(distinct if(team=1,by_,-by_))ny,
        sum(alive) active,sum(poss-1) away_count
        from raw group by 1 order by 1""").fetchnumpy()
    for a in clocks.values():
        assert not np.ma.is_masked(a)
    tick=clocks["t"].astype(np.int64)
    half=clocks["half_no"].astype(np.int8)
    assert np.array_equal(half,clocks["last_half"])
    assert (np.diff(tick)[np.diff(half)==0]==100).all()and np.count_nonzero(np.diff(half))==1
    assert (clocks["nx"]==1).all()and (clocks["ny"]==1).all()
    assert np.all(clocks["home"]==clocks["high1"])and np.all(clocks["away"]==clocks["high2"])
    assert np.all(2*clocks["active"]!=clocks['n'])and np.all(2*clocks["away_count"]!=clocks["n"])
    phases=np.stack([clocks["home"],clocks["away"]],axis=1).astype("i1")
    assert set(map(tuple,phases.tolist()))=={(2,3),(3,2),(4,5),(5,4),(6,6)}
    live=phases[:,0]!=6
    team=np.where(live,np.where(np.isin(phases[:,0],[2,5]),1,2),0).astype("i1")
    assert np.array_equal(live,clocks["live"])and np.array_equal(team[live],clocks["possession"][live])
    players=db.execute("select distinct team,id from raw order by 1,2").fetchall()
    ids=np.array([j for _,j in players],dtype="i8")
    groups=np.array([j for j,_ in players],dtype="i1")
    assert len(set(ids))==len(players)
    xy=np.full((len(tick),1+len(players),2),np.nan)
    xy[:,0]=np.column_stack((clocks["bx"]+52.5,clocks["by_"]+34))
    for j,(g,player)in enumerate(players,1):
        records=db.execute("select t,x,y from raw where team=? and id=? order by t",[g,player]).fetchnumpy()
        idx=tick.searchsorted(records["t"])
        sign=1 if g==1 else -1
        xy[idx,j,0]=52.5+records["x"]*sign
        xy[idx,j,1]=34+records["y"]*sign
    assert np.isfinite(xy[:,0]).all()
    assert np.all(np.isfinite(xy[:,1:,0]).sum(axis=1)==clocks['n'])
    assert set(clocks["n"].tolist())=={22,23}
    header=dict(frames=len(tick),rows=checks[0],halfTicks=[int(sum(half==h))for h in (1,2)],
                changes=int(np.count_nonzero(clocks["n"]==23)),playerCount=len(players),
                liveDisagree=int(np.count_nonzero(clocks["n_live"]!=1)),possDisagree=int(np.count_nonzero(clocks["n_poss"]!=1)),
                live=int(live.sum()))
    return dict(tick=tick,half=half,ids=ids,team=groups,xy=xy),dict(phase=phases,possession=team),header


def run():
    BOX.mkdir(parents=True,exist_ok=True)
    version=guard("groningen-index",[HERE/"groningen.py",HERE/"GRONINGEN.md"])
    with duckdb.connect(config={"threads":2})as db:
        unpack(db)
        arrays,refs,header=extract(db)
        header["centroids"]=centroid_check(db)
    table={**read_table(1),**read_table(2)}
    a={(int(j),int(y))for j,y in zip(arrays["ids"],arrays["team"],strict=True)}
    b={(int(j),r["team"])for j,r in table.items()}
    header.update(coordinatesOnly=sorted(a-b),physicalOnly=sorted(b-a),eligible=len(a&b),
                  maxSumError=round(max(abs(q[k]["metres"]-sum(v["metres"]for v in q[k]["windows"]))
                          for q in table.values()for k in ("gross","net")),5))
    assert len(a&b)==26
    for dest,series in ((INDEX,arrays),(MARKS,refs)):
        tmp=dest.with_suffix(".part.npz")
        np.savez(tmp,**series)
        tmp.replace(dest)
    save(KPI,table)
    save(QUALITY,dict(version=version,source=file_hash(INDEX),ref=file_hash(MARKS),kpi=file_hash(KPI),**header))
    print(header,flush=True)


if __name__=="__main__":
    run()
