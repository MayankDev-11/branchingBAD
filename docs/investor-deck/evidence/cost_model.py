"""RootTrace cost and unit-economics model. Reproducible: python cost_model.py
Inputs: measured Bedrock usage logs (synthetic demo data only) + founder-supplied plan inputs.
Every assumption is a named constant below. Nothing here is a quote from an AWS invoice."""
import json, os, statistics as st
HERE = os.path.dirname(os.path.abspath(__file__))
FX = 84.50
# USD per 1M tokens. Founder-supplied reference card (9 Nov 2026, AWS Bedrock list prices); verify against the invoice.
RATES = {"sonnet_au": dict(inp=3.30, out=16.50, cw5=4.125, cr=0.33, batch_in=1.65, batch_out=8.25),
         "haiku_au": dict(inp=1.10, out=5.50, cw5=1.375, cr=0.11, batch_in=0.55, batch_out=2.75),
         "sonnet_global": dict(inp=3.00, out=15.00, cw5=3.75, cr=0.30, batch_in=1.50, batch_out=7.50)}
# Supplied plan inputs (INR / month). calls = "Claude calls" = Bedrock Converse invocations.
PLAN = {"free": dict(calls=5, infra=1.0, gateway=0.0, price=0.0, old_claude=3.68),
        "student": dict(calls=31, infra=15.0, gateway=4.0, price=99.0, old_claude=18.44),
        "pro": dict(calls=55, infra=30.0, gateway=13.0, price=399.0, old_claude=41.07)}
BLENDED = dict(price=718.25, cogs=118.0); TEAMS = dict(price=1605.50, cogs=144.0); CHURN = 0.045; CAC_PRO = 1521.0
M12 = dict(free=30000, student=2500, pro=4500, seats=1300)
Y1 = dict(revenue=20743810, gp=17025656, claude=1577495)
def inr(x):  # Indian digit grouping
    s = f"{abs(x):.0f}"; neg = "-" if x < 0 else ""
    if len(s) <= 3: return neg + s
    head, tail = s[:-3], s[-3:]; parts = []
    while len(head) > 2: parts.insert(0, head[-2:]); head = head[:-2]
    if head: parts.insert(0, head)
    return neg + ",".join(parts + [tail])
def cost(u, r): return (u["input"] * r["inp"] + u["output"] * r["out"]) / 1e6 * FX
def pct(v, p):
    v = sorted(v); k = (len(v) - 1) * p; f = int(k); c = min(f + 1, len(v) - 1); return v[f] + (v[c] - v[f]) * (k - f)
def workflows(L):
    wf, cur = [], []
    for x in L:
        start = (x["tag"] == "ask" and x["input"] < 900) or (x["tag"] == "draft" and (not cur or cur[0]["tag"] != "draft" or len(cur) == 2))
        if start and cur: wf.append(cur); cur = []
        cur.append(x)
    return wf + ([cur] if cur else [])
def measure(name, rk):
    L = json.load(open(os.path.join(HERE, f"usage_{name}.json"))); r = RATES[rk]
    c = [cost(x, r) for x in L]; wf = workflows(L)
    asks = [w for w in wf if w[0]["tag"] == "ask"]; drafts = [w for w in wf if w[0]["tag"] == "draft"]
    ac = [sum(cost(x, r) for x in w) for w in asks]
    return dict(calls=len(L), asks=len(asks), drafts=len(drafts), in_tok=sum(x["input"] for x in L), out_tok=sum(x["output"] for x in L),
        cache_tok=sum(x["cache_read"] + x["cache_write"] for x in L), retries=sum(x["retries"] or 0 for x in L), models=sorted({x["model"] for x in L}),
        regions=sorted({x["region"] for x in L}), guardrail=all(x["guardrail"] for x in L),
        per_call=st.mean(c), p90_call=pct(c, .9), per_ask=st.mean(ac), p90_ask=pct(ac, .9),
        ask_call=st.mean(cost(x, r) for x in L if x["tag"] == "ask"), draft_call=(st.mean(cost(x, r) for x in L if x["tag"] == "draft") if drafts or any(x["tag"] == "draft" for x in L) else None),
        ask_in=st.mean(sum(x["input"] for x in w) for w in asks), mean_in=st.mean(x["input"] for x in L), mean_out=st.mean(x["output"] for x in L))
def tiers(per_call):
    out = {}
    for t, p in PLAN.items():
        cl = p["calls"] * per_call; cogs = cl + p["infra"] + p["gateway"]; gp = p["price"] - cogs
        out[t] = dict(claude=cl, cogs=cogs, gp=gp, gm=(gp / p["price"] if p["price"] else None))
    return out
if __name__ == "__main__":
    S = measure("sonnet", "sonnet_au"); H = measure("haiku", "haiku_au")
    G = st.mean(cost(x, RATES["sonnet_global"]) for x in json.load(open(os.path.join(HERE, "usage_sonnet.json"))))
    R = {"measured": {"sonnet_au": S, "haiku_au": H, "sonnet_tokens_at_global_rate_per_call": G}}
    TS, TH = tiers(S["per_call"]), tiers(H["per_call"]); R["tiers_sonnet"], R["tiers_haiku"] = TS, TH
    # Pro vs claim
    pro = TS["pro"]; R["pro_vs_41_07"] = dict(observed=pro["claude"], delta=pro["claude"] - 41.07, pct_over=pro["claude"] / 41.07 - 1,
        required_cut_to_41_07=1 - 41.07 / pro["claude"], vs_65_cut=1 - pro["claude"] / 65)
    # Sensitivities on Pro Claude cost (55 calls)
    asks55 = 55 / 3
    R["sens_pro_claude"] = dict(all_ask=55 * S["ask_call"], all_draft=55 * S["draft_call"], real_user_packet=asks55 * (S["per_ask"] + 415 * RATES["sonnet_au"]["inp"] / 1e6 * FX),
        p90_ask_workflow=asks55 * S["p90_ask"], sonnet_global_rates=55 * G, per_converse_if_calls_are_asks=55 * S["per_ask"])
    # Caching ceiling: refactored, >=1,024-token static prefix on each of the calls, 5-min cache
    r = RATES["sonnet_au"]; prefix = 1024
    save_hit = prefix * (r["inp"] - r["cr"]) / 1e6 * FX; extra_miss = prefix * (r["cw5"] - r["inp"]) / 1e6 * FX
    R["cache"] = {h: 55 * (h * save_hit - (1 - h) * extra_miss) for h in (0, .5, .66, .9, 1.0)}
    R["cache_breakeven_hit_for_41_07"] = ((pro["claude"] - 41.07) / 55 + extra_miss) / (save_hit + extra_miss)
    # Student/Free/Pro per-user summary old vs new
    # M12 totals
    def m12(tr, blended_ai_adj, teams_ai_adj, pro_price_blended=True):
        cnt = M12; rev_up = cnt["student"] * 99 + cnt["pro"] * 718.25 + cnt["seats"] * 1605.5
        rev_cons = cnt["student"] * 99 + cnt["pro"] * 399 + cnt["seats"] * 1605.5
        cogs_free, cogs_stu = cnt["free"] * tr["free"]["cogs"], cnt["student"] * tr["student"]["cogs"]
        pro_base_cogs = tr["pro"]["cogs"]; ai_delta = tr["pro"]["claude"] - 41.07
        pro_bl_cogs = BLENDED["cogs"] + ai_delta; teams_cogs = TEAMS["cogs"] + ai_delta
        up = cogs_free + cogs_stu + cnt["pro"] * pro_bl_cogs + cnt["seats"] * teams_cogs
        cons = cogs_free + cogs_stu + cnt["pro"] * pro_base_cogs + cnt["seats"] * teams_cogs
        return dict(rev_up=rev_up, cogs_up=up, gp_up=rev_up - up, gm_up=(rev_up - up) / rev_up, rev_cons=rev_cons, cogs_cons=cons,
                    gp_cons=rev_cons - cons, gm_cons=(rev_cons - cons) / rev_cons, pro_bl_cogs=pro_bl_cogs, teams_cogs=teams_cogs)
    R["m12_old_plan_cogs"] = M12["free"] * 4.68 + M12["student"] * 37.44 + M12["pro"] * 118 + M12["seats"] * 144
    R["m12_sonnet"], R["m12_haiku"] = m12(TS, 0, 0), m12(TH, 0, 0)
    # Year 1: scale Claude spend by M12-mix ratio (monthly user counts not supplied)
    def claude_m12(per_user): return M12["free"] * per_user["free"] + M12["student"] * per_user["student"] + (M12["pro"] + M12["seats"]) * per_user["pro"]
    old = claude_m12({k: v["old_claude"] for k, v in PLAN.items()})
    for key, tr in (("y1_sonnet", TS), ("y1_haiku", TH)):
        ratio = claude_m12({k: tr[k]["claude"] for k in PLAN}) / old; cl = Y1["claude"] * ratio; cogs_old = Y1["revenue"] - Y1["gp"]
        cogs = cogs_old - Y1["claude"] + cl; R[key] = dict(ratio=ratio, claude=cl, cogs=cogs, gp=Y1["revenue"] - cogs, gm=(Y1["revenue"] - cogs) / Y1["revenue"])
    R["m12_ai_total"] = {"sonnet": {k: M12[k if k != "seats" else "seats"] for k in M12}}
    ai = lambda tr, per: dict(free=M12["free"] * tr["free"]["claude"], student=M12["student"] * tr["student"]["claude"], pro=M12["pro"] * tr["pro"]["claude"], seats=M12["seats"] * tr["pro"]["claude"])
    R["m12_ai_total"] = {"sonnet": ai(TS, 0), "haiku": ai(TH, 0)}
    R["m12_ai_total"]["old_plan"] = dict(free=M12["free"] * 3.68, student=M12["student"] * 18.44, pro=M12["pro"] * 41.07, seats=M12["seats"] * 41.07)
    # Unit economics
    def ue(gp, cac=CAC_PRO): return dict(gp=gp, ltv=gp / CHURN, ltv_cac=gp / CHURN / cac, payback=cac / gp)
    R["ue_pro_old"] = ue(399 - 84.07); R["ue_pro_sonnet"] = ue(TS["pro"]["gp"]); R["ue_pro_haiku"] = ue(TH["pro"]["gp"])
    R["ue_blended_old"] = ue(600.25); R["ue_blended_sonnet"] = ue(718.25 - R["m12_sonnet"]["pro_bl_cogs"])
    # Trial: per trial started
    def trial(pro_cogs, conv=.35, trial_cost=35.0, promo=199.0, post=399.0, churn=CHURN):
        g1 = promo - pro_cogs; g2 = post - pro_cogs; s = 1 - churn
        per_conv = g1 * (1 + s) + g2 * s * s / churn
        return dict(per_converted=per_conv, per_trial=conv * per_conv - trial_cost)
    R["trial_old_cogs"] = trial(84.07); R["trial_sonnet"] = trial(TS["pro"]["cogs"]); R["trial_haiku"] = trial(TH["pro"]["cogs"])
    R["trial_sens_sonnet"] = {c: trial(TS["pro"]["cogs"], conv=c)["per_trial"] for c in (.10, .20, .35)}
    R["trial_backsolve"] = (2282 + 35) / .35
    # Teams seat sensitivity
    ai_delta = TS["pro"]["claude"] - 41.07
    R["teams_sonnet"] = dict(cogs=TEAMS["cogs"] + ai_delta, gp=TEAMS["price"] - TEAMS["cogs"] - ai_delta, gm=(TEAMS["price"] - TEAMS["cogs"] - ai_delta) / TEAMS["price"])
    json.dump(R, open(os.path.join(HERE, "model_output.json"), "w"), indent=1, default=float)
    f = lambda x: round(x, 2) if isinstance(x, float) else x
    def show(d, ind=0):
        for k, v in d.items():
            if isinstance(v, dict): print(" " * ind + str(k)); show(v, ind + 2)
            else: print(" " * ind + f"{k}: {f(v)}")
    show(R)
