# usage: base ours theirs out  -> theirs + (cells ours changed vs base)
import sys,openpyxl
b,o,t,out=sys.argv[1:]
B=openpyxl.load_workbook(b);O=openpyxl.load_workbook(o);T=openpyxl.load_workbook(t)
n=0;clash=[]
for ws in O:
    wb=B[ws.title] if ws.title in B.sheetnames else None
    wt=T[ws.title]
    for row in ws.iter_rows():
        for c in row:
            bv=wb[c.coordinate].value if wb else None
            if c.value!=bv:
                tv=wt[c.coordinate].value
                if tv!=bv and tv!=c.value: clash.append((ws.title,c.coordinate,bv,c.value,tv))
                wt[c.coordinate].value=c.value;n+=1
T.save(out);print('applied',n,'clashes',clash)
