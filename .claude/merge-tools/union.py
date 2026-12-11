import sys,re
for f in sys.argv[1:]:
    out=[];st=None
    for l in open(f).read().split('\n'):
        if l.startswith('<<<<<<< '): st='o';continue
        if l.startswith('||||||| ') and st: st='b';continue
        if l=='=======' and st: st='t';continue
        if l.startswith('>>>>>>> ') and st: st=None;continue
        if st=='b': continue
        out.append(l)
    open(f,'w').write('\n'.join(out))
