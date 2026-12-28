#!/usr/bin/env python3
"""Put the renewed author certificate into a signed store package (build-wgt.sh --store calls this).

The Samsung store ties our app to the author KEY. The certificate for that key ended on 2027-01-01 and
was renewed until 2041 (author.crt, ca.crt here; both public, both are inside every package). The key
file on the build machine still carries the old one. An author signature covers the files, not the
certificate, so the old certificate is swapped for the new one and the author signature stays as it is.
The second (distributor) signature covers the author part, so it is made again with the Tizen SDK's
public test signer, the same one the package came with.

A package signed by anybody else's key is left alone. Python 3 and openssl only.
Usage: apply.py <package.wgt> [--certs <folder>] [--signer <pem with key and certificate>]
"""
import base64, hashlib, os, re, subprocess, sys, tempfile, zipfile
from urllib.parse import unquote

HERE = os.path.dirname(os.path.abspath(__file__))
AUTHOR, DIST = 'author-signature.xml', 'signature1.xml'
CERT = re.compile(r'(<(?:\w+:)?X509Certificate>)([^<]+)(<)')
SDK_SIGNER = 'tools/certificate-generator/certificates/distributor/tizen-distributor-signer.p12'
SDK_SIGNER_PASS = 'tizenpkcs12passfordsigner'  # public: the same in every copy of the Tizen SDK


def stop(msg):
    sys.exit('FATAL: ' + msg)


def openssl(*args, data=None):
    p = subprocess.run(['openssl', *args], input=data, capture_output=True)
    return p.stdout if p.returncode == 0 else None


def lines(raw):
    s = base64.b64encode(raw).decode()
    return '\n' + '\n'.join(s[i:i + 76] for i in range(0, len(s), 76)) + '\n'


def unb64(s):
    return base64.b64decode(re.sub(r'\s', '', s))


def der(pem_file):
    out = openssl('x509', '-in', pem_file, '-outform', 'DER')
    return out or stop('cannot read ' + pem_file)


def pubkey(cert_der):
    return openssl('x509', '-inform', 'DER', '-noout', '-pubkey', data=cert_der) or stop('unreadable certificate in the package')


def certs(xml):
    return [unb64(m[1]) for m in CERT.findall(xml)]


def signed_info(xml):
    """The exact bytes that are signed: SignedInfo in canonical form, with its namespace written out."""
    s = re.search(r'<SignedInfo>.*?</SignedInfo>', xml, re.S)
    if not s:
        stop('no SignedInfo in the signature')
    s = re.sub(r'<(\w+)((?:\s[^<>]*?)?)\s*/>', r'<\1\2></\1>', s.group(0))
    return s.replace('<SignedInfo>', '<SignedInfo xmlns="http://www.w3.org/2000/09/xmldsig#">', 1).encode()


def check(files):
    """Both signatures are good and between them cover every file. Stops the build if not."""
    for name in (AUTHOR, DIST):
        xml = files[name].decode()
        if 'rsa-sha512' not in xml or 'xmlenc#sha512' not in xml:
            stop(name + ' does not use SHA-512')
        with tempfile.TemporaryDirectory() as t:
            pub, sig = os.path.join(t, 'pub'), os.path.join(t, 'sig')
            open(pub, 'wb').write(pubkey(certs(xml)[0]))
            open(sig, 'wb').write(unb64(re.search(r'<SignatureValue>([^<]+)<', xml).group(1)))
            if openssl('dgst', '-sha512', '-verify', pub, '-signature', sig, data=signed_info(xml)) is None:
                stop(name + ': the signature is not valid')
        seen = set()
        for uri, digest in re.findall(r'<Reference URI="([^"#][^"]*)">.*?<DigestValue>([^<]+)<', xml, re.S):
            uri = unquote(uri)
            seen.add(uri)
            if uri not in files or hashlib.sha512(files[uri]).digest() != unb64(digest):
                stop(f'{name}: {uri} is not the file that was signed')
        if seen != set(files) - {DIST} - ({AUTHOR} if name == AUTHOR else set()):
            stop(name + ' does not cover every file')


def signer_pem(path):
    if path:
        return open(path, 'rb').read()
    p12 = os.path.join(os.environ.get('TIZEN_STUDIO', os.path.expanduser('~/tizen-studio')), SDK_SIGNER)
    for extra in (['-legacy'], []):  # openssl 3 needs -legacy for this old file, older versions do not know it
        pem = openssl('pkcs12', '-in', p12, '-passin', 'pass:' + SDK_SIGNER_PASS, '-nodes', *extra)
        if pem and b'PRIVATE KEY' in pem:
            return pem
    stop('cannot open the Tizen SDK\'s public signer ' + p12 + ' (set TIZEN_STUDIO to the SDK folder)')


def main(argv):
    opt, rest = {'--certs': HERE, '--signer': None}, []
    it = iter(argv)
    for a in it:
        if a in opt:
            opt[a] = next(it, None) or stop(a + ' needs a value')
        else:
            rest.append(a)
    if len(rest) != 1:
        stop('usage: apply.py <package.wgt>')
    path, folder = rest[0], opt['--certs']
    author, ca = der(os.path.join(folder, 'author.crt')), der(os.path.join(folder, 'ca.crt'))
    with zipfile.ZipFile(path) as z:
        order = [i.filename for i in z.infolist() if not i.is_dir()]
        files = {n: z.read(n) for n in order}
    if AUTHOR not in files or DIST not in files:
        stop('the package is not signed')
    a = files[AUTHOR].decode()
    if pubkey(certs(a)[0]) != pubkey(author):
        print('Author certificate: signed with another key than ScreenTinker\'s store key, left as it is.')
        print('  The Samsung store takes an update only when it is signed with the key the app was registered with.')
        return
    check(files)
    if certs(a) != [author, ca]:
        if len(certs(a)) != 2:
            stop('expected two certificates in ' + AUTHOR)
        new = iter((author, ca))
        files[AUTHOR] = CERT.sub(lambda m: m[1] + lines(next(new)) + m[3], a).encode()
        d = files[DIST].decode()
        digest = base64.b64encode(hashlib.sha512(files[AUTHOR]).digest()).decode()
        d, n = re.subn(r'(<Reference URI="author-signature\.xml">.*?<DigestValue>)[^<]+(<)', lambda m: m[1] + digest + m[2], d, flags=re.S)
        if n != 1:
            stop(DIST + ' does not name ' + AUTHOR)
        fd, key = tempfile.mkstemp()  # 0600
        try:
            with os.fdopen(fd, 'wb') as f:
                f.write(signer_pem(opt['--signer']))
            if openssl('x509', '-in', key, '-outform', 'DER') != certs(d)[0]:
                stop('the package has another distributor signature than the Tizen SDK\'s public signer; sign store packages with the ScreenTinker profile')
            sig = openssl('dgst', '-sha512', '-sign', key, data=signed_info(d)) or stop('could not sign')
        finally:
            os.unlink(key)
        files[DIST] = re.sub(r'(<SignatureValue>)[^<]+(<)', lambda m: m[1] + lines(sig) + m[2], d).encode()
        check(files)
        tmp = path + '.new'
        with zipfile.ZipFile(tmp, 'w', zipfile.ZIP_DEFLATED) as z:
            for n in order:
                z.writestr(n, files[n], zipfile.ZIP_DEFLATED)
        os.replace(tmp, path)
    end = openssl('x509', '-inform', 'DER', '-noout', '-enddate', data=author).decode().strip().split('=', 1)[1]
    print(f'Author certificate: renewed one in place, valid until {end}. Both signatures checked.')


if __name__ == '__main__':
    main(sys.argv[1:])
