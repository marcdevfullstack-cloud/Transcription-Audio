-- Lance l'outil de transcription en arrière-plan (sans Terminal) et ouvre la page.
set dossier to do shell script "dirname " & quoted form of (POSIX path of (path to me))
set installe to do shell script "test -f " & quoted form of (dossier & "/.venv-mac/.installe") & " && echo oui || echo non"
if installe is "non" then
	display dialog "Première utilisation : l'installation va s'ouvrir dans le Terminal (quelques minutes, une seule fois). Ensuite, cette icône suffira." buttons {"OK"} default button 1 with title "Transcription Audio"
	do shell script "open " & quoted form of (dossier & "/Lancer-Mac.command")
else
	do shell script "cd " & quoted form of dossier & " || exit 1; nohup ./.venv-mac/bin/python server.py --arriere-plan < /dev/null > /dev/null 2>&1 &"
end if
