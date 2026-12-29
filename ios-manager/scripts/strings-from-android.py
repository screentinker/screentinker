#!/usr/bin/env python3
"""Build ios-manager/Shared/Resources/<lang>.lproj/Localizable.strings from the Android Manager's
strings (android-admin/app/src/main/res/values*/strings.xml), so both apps say the same thing in the
same eleven languages. Run it after changing those files:

    python3 ios-manager/scripts/strings-from-android.py

The keys stay the Android names. Placeholders are converted (%1$s -> %1$@, %1$d -> %1$ld). The few
strings only the iOS app has (the broadcast picker, the Share Extension) are below, per language;
server/test/ios-manager-strings.test.js checks that every language has every key.
"""
import os
import re
import sys
import xml.etree.ElementTree as ET

ROOT = os.path.dirname(os.path.dirname(os.path.dirname(os.path.abspath(__file__))))
RES = os.path.join(ROOT, 'android-admin', 'app', 'src', 'main', 'res')
OUT = os.path.join(ROOT, 'ios-manager', 'Shared', 'Resources')

# Android resource folder -> iOS lproj
LOCALES = {
    'values': 'en', 'values-ar': 'ar', 'values-de': 'de', 'values-es': 'es', 'values-fr': 'fr', 'values-hi': 'hi',
    'values-it': 'it', 'values-ja': 'ja', 'values-nl': 'nl', 'values-pt': 'pt', 'values-zh': 'zh-Hans',
}

# Android-only strings the iOS app never shows (the foreground-service notification, the launcher
# shortcut): left out so nobody translates them twice.
SKIP = {'gs_channel', 'gs_shortcut', 'gs_notif_title', 'gs_notif_connecting', 'gs_notif_connecting_to',
        'gs_notif_live', 'server_hosted', 'servers_switch'}

IOS_ONLY = {
    'server_hosted': {l: 'screentinker.com' for l in LOCALES.values()},
    'done': {
        'ar': 'تم',
        'en': 'Done', 'de': 'Fertig', 'es': 'Listo', 'fr': 'OK', 'hi': 'हो गया', 'it': 'Fine',
        'ja': '完了', 'nl': 'Gereed', 'pt': 'Concluído', 'zh-Hans': '完成',
    },
    'bc_tap_start': {
        'ar': 'اضغط على الزر الدائري واختر ScreenTinker ثم "بدء البث". تظهر شاشتك على الشاشة خلال بضع ثوانٍ.',
        'en': 'Tap the round button, choose ScreenTinker, then Start Broadcast. Your screen appears on the screen within a few seconds.',
        'de': 'Tippe auf die runde Taste, wähle ScreenTinker und dann „Übertragung starten“. Dein Bildschirm erscheint nach wenigen Sekunden auf dem Display.',
        'es': 'Toca el botón redondo, elige ScreenTinker y luego Iniciar transmisión. Tu pantalla aparecerá en la pantalla en unos segundos.',
        'fr': 'Touchez le bouton rond, choisissez ScreenTinker, puis Commencer la diffusion. Votre écran apparaît sur l’écran en quelques secondes.',
        'hi': 'गोल बटन पर टैप करें, ScreenTinker चुनें, फिर Start Broadcast। कुछ ही सेकंड में आपकी स्क्रीन डिस्प्ले पर दिखेगी।',
        'it': 'Tocca il pulsante rotondo, scegli ScreenTinker e poi Avvia trasmissione. Il tuo schermo compare sullo schermo in pochi secondi.',
        'ja': '丸いボタンをタップし、ScreenTinker を選んで「ブロードキャストを開始」を押してください。数秒で画面がディスプレイに表示されます。',
        'nl': 'Tik op de ronde knop, kies ScreenTinker en daarna Start uitzending. Je scherm verschijnt binnen enkele seconden op het scherm.',
        'pt': 'Toque no botão redondo, escolha ScreenTinker e depois Iniciar transmissão. Seu ecrã aparece na tela em poucos segundos.',
        'zh-Hans': '轻点圆形按钮，选择 ScreenTinker，然后点“开始直播”。几秒钟后你的屏幕就会显示在大屏上。',
    },
    'bc_start_note': {
        'ar': 'يطلب iOS ذلك في كل مرة: لا يستطيع التطبيق بدء بث الشاشة من تلقاء نفسه.',
        'en': 'iOS asks for this every time: the app cannot start a screen broadcast by itself.',
        'de': 'iOS fragt jedes Mal danach: Die App kann eine Bildschirmübertragung nicht selbst starten.',
        'es': 'iOS lo pide cada vez: la app no puede iniciar una transmisión de pantalla por sí sola.',
        'fr': 'iOS le demande à chaque fois : l’app ne peut pas lancer seule une diffusion de l’écran.',
        'hi': 'iOS हर बार यह पूछता है: ऐप खुद से स्क्रीन ब्रॉडकास्ट शुरू नहीं कर सकता।',
        'it': 'iOS lo chiede ogni volta: l’app non può avviare da sola una trasmissione dello schermo.',
        'ja': 'iOS では毎回この操作が必要です。アプリが自動で画面のブロードキャストを開始することはできません。',
        'nl': 'iOS vraagt dit elke keer: de app kan zelf geen schermuitzending starten.',
        'pt': 'O iOS pede isto sempre: a app não consegue iniciar uma transmissão do ecrã sozinha.',
        'zh-Hans': 'iOS 每次都会要求这样做：应用无法自行开始屏幕直播。',
    },
    'bc_stop_note': {
        'ar': 'يمكنك أيضًا الإيقاف من الشريط الأحمر أعلى الهاتف أو من مركز التحكم.',
        'en': 'You can also stop from the red bar at the top of your phone or from Control Center.',
        'de': 'Du kannst auch über die rote Leiste oben auf dem Telefon oder im Kontrollzentrum beenden.',
        'es': 'También puedes detenerlo desde la barra roja en la parte superior o desde el Centro de control.',
        'fr': 'Vous pouvez aussi arrêter depuis la barre rouge en haut du téléphone ou depuis le Centre de contrôle.',
        'hi': 'आप फ़ोन के ऊपर लाल पट्टी या कंट्रोल सेंटर से भी रोक सकते हैं।',
        'it': 'Puoi anche fermarlo dalla barra rossa in alto o dal Centro di Controllo.',
        'ja': '画面上部の赤いバーやコントロールセンターからも停止できます。',
        'nl': 'Je kunt ook stoppen via de rode balk boven aan je telefoon of via het Bedieningspaneel.',
        'pt': 'Também pode parar na barra vermelha no topo do telemóvel ou no Centro de Controlo.',
        'zh-Hans': '你也可以通过手机顶部的红色栏或控制中心停止。',
    },
    'bc_expired': {
        'ar': 'لم تبدأ المشاركة في الوقت المحدد. اضغط على "مشاركة شاشتي" من جديد.',
        'en': 'The share was not started in time. Tap Share my screen again.',
        'de': 'Die Freigabe wurde nicht rechtzeitig gestartet. Tippe erneut auf „Meinen Bildschirm teilen“.',
        'es': 'No se inició a tiempo. Toca Compartir mi pantalla otra vez.',
        'fr': 'Le partage n’a pas démarré à temps. Touchez de nouveau Partager mon écran.',
        'hi': 'शेयर समय पर शुरू नहीं हुआ। फिर से "मेरी स्क्रीन शेयर करें" पर टैप करें।',
        'it': 'La condivisione non è partita in tempo. Tocca di nuovo Condividi il mio schermo.',
        'ja': '時間内に共有が開始されませんでした。もう一度「画面を共有」をタップしてください。',
        'nl': 'Het delen is niet op tijd gestart. Tik opnieuw op Mijn scherm delen.',
        'pt': 'A partilha não começou a tempo. Toque de novo em Partilhar o meu ecrã.',
        'zh-Hans': '共享没有及时开始。请再次轻点“共享我的屏幕”。',
    },
    'bc_not_started': {
        'ar': 'ابدأ المشاركة من تطبيق ScreenTinker Manager، ثم اختر ScreenTinker هنا.',
        'en': 'Start the share from the ScreenTinker Manager app, then choose ScreenTinker here.',
        'de': 'Starte die Freigabe in der App ScreenTinker Manager und wähle dann hier ScreenTinker.',
        'es': 'Inicia el uso compartido desde la app ScreenTinker Manager y luego elige ScreenTinker aquí.',
        'fr': 'Lancez le partage depuis l’app ScreenTinker Manager, puis choisissez ScreenTinker ici.',
        'hi': 'ScreenTinker Manager ऐप से शेयर शुरू करें, फिर यहाँ ScreenTinker चुनें।',
        'it': 'Avvia la condivisione dall’app ScreenTinker Manager, poi scegli ScreenTinker qui.',
        'ja': 'ScreenTinker Manager アプリから共有を開始し、ここで ScreenTinker を選んでください。',
        'nl': 'Start het delen vanuit de app ScreenTinker Manager en kies hier daarna ScreenTinker.',
        'pt': 'Inicie a partilha na app ScreenTinker Manager e depois escolha ScreenTinker aqui.',
        'zh-Hans': '请先在 ScreenTinker Manager 应用中开始共享，然后在这里选择 ScreenTinker。',
    },
    'ext_preparing': {
        'ar': 'جارٍ تجهيز ملفاتك…',
        'en': 'Getting your files ready…', 'de': 'Dateien werden vorbereitet…', 'es': 'Preparando tus archivos…',
        'fr': 'Préparation de vos fichiers…', 'hi': 'आपकी फ़ाइलें तैयार की जा रही हैं…', 'it': 'Preparazione dei file…',
        'ja': 'ファイルを準備しています…', 'nl': 'Bestanden worden klaargezet…', 'pt': 'A preparar os ficheiros…',
        'zh-Hans': '正在准备你的文件…',
    },
    'ext_nothing': {
        'ar': 'لا توجد صورة أو فيديو للرفع.',
        'en': 'There was no photo or video to upload.', 'de': 'Es gab kein Foto oder Video zum Hochladen.',
        'es': 'No había ninguna foto ni vídeo para subir.', 'fr': 'Aucune photo ni vidéo à envoyer.',
        'hi': 'अपलोड करने के लिए कोई फ़ोटो या वीडियो नहीं था।', 'it': 'Non c’era nessuna foto o video da caricare.',
        'ja': 'アップロードできる写真やビデオがありませんでした。', 'nl': 'Er was geen foto of video om te uploaden.',
        'pt': 'Não havia fotografia nem vídeo para enviar.', 'zh-Hans': '没有可上传的照片或视频。',
    },
    'ext_done': {
        'ar': 'الملفات المرفوعة إلى %2$@: %1$ld. افتح ScreenTinker Manager لاختيار الشاشات.',
        'en': 'Uploaded %1$ld file(s) to %2$@. Open ScreenTinker Manager to choose the screens.',
        'de': '%1$ld Datei(en) auf %2$@ hochgeladen. Öffne ScreenTinker Manager, um die Bildschirme auszuwählen.',
        'es': 'Se subieron %1$ld archivo(s) a %2$@. Abre ScreenTinker Manager para elegir las pantallas.',
        'fr': '%1$ld fichier(s) envoyé(s) sur %2$@. Ouvrez ScreenTinker Manager pour choisir les écrans.',
        'hi': '%2$@ पर %1$ld फ़ाइल(ें) अपलोड हुईं। स्क्रीन चुनने के लिए ScreenTinker Manager खोलें।',
        'it': '%1$ld file caricati su %2$@. Apri ScreenTinker Manager per scegliere gli schermi.',
        'ja': '%2$@ に %1$ld 件アップロードしました。ScreenTinker Manager を開いて画面を選んでください。',
        'nl': '%1$ld bestand(en) geüpload naar %2$@. Open ScreenTinker Manager om de schermen te kiezen.',
        'pt': '%1$ld ficheiro(s) enviado(s) para %2$@. Abra o ScreenTinker Manager para escolher os ecrãs.',
        'zh-Hans': '已上传 %1$ld 个文件到 %2$@。打开 ScreenTinker Manager 选择屏幕。',
    },
}


def android_text(el):
    """The string as Android shows it: \\' \\" \\n \\@ unescaped, surrounding quotes dropped."""
    s = ''.join(el.itertext())
    if len(s) >= 2 and s[0] == '"' and s[-1] == '"':
        s = s[1:-1]
    s = re.sub(r'\\(.)', lambda m: {'n': '\n', 't': '\t'}.get(m.group(1), m.group(1)), s)
    return s


def ios_format(s):
    s = re.sub(r'%(\d+)\$s', r'%\1$@', s)
    s = re.sub(r'%(\d+)\$d', r'%\1$ld', s)
    return s


def quote(s):
    return '"' + s.replace('\\', '\\\\').replace('"', '\\"').replace('\n', '\\n') + '"'


def main():
    check = '--check' in sys.argv
    stale = []
    for folder, lang in LOCALES.items():
        path = os.path.join(RES, folder, 'strings.xml')
        strings = {}
        for el in ET.parse(path).getroot().findall('string'):
            name = el.get('name')
            if name in SKIP or el.get('translatable') == 'false':
                continue
            strings[name] = ios_format(android_text(el))
        for key, per_lang in IOS_ONLY.items():
            strings[key] = per_lang[lang]
        lines = ['/* Generated by ios-manager/scripts/strings-from-android.py from android-admin strings. Do not edit. */', '']
        lines += [f'{quote(k)} = {quote(strings[k])};' for k in sorted(strings)]
        text = '\n'.join(lines) + '\n'
        out_dir = os.path.join(OUT, f'{lang}.lproj')
        out = os.path.join(out_dir, 'Localizable.strings')
        old = open(out, encoding='utf-8').read() if os.path.exists(out) else None
        if old != text:
            stale.append(out)
            if not check:
                os.makedirs(out_dir, exist_ok=True)
                with open(out, 'w', encoding='utf-8') as f:
                    f.write(text)
    if check and stale:
        print('out of date (run ios-manager/scripts/strings-from-android.py):\n  ' + '\n  '.join(stale))
        sys.exit(1)
    print(('checked' if check else 'wrote') + f' {len(LOCALES)} languages')


if __name__ == '__main__':
    main()
