/** What the engine and the browser may have to say. {reason} stands for another message. */
export default {
  // Microphone and sound output
  'The browser did not allow this. Try again.': 'Le navigateur ne l’a pas permis. Réessaie.',
  '{name} is in your downloads. Send it as you like.': '{name} est dans tes téléchargements. Envoie-le comme tu veux.',
  'Microphone access was denied. Allow it in your browser settings.': 'L’accès au micro a été refusé. Autorise-le dans les réglages du navigateur.',
  'No microphone found. Connect one, then try again.': 'Aucun micro trouvé. Branche-en un, puis réessaie.',
  'Another application is using this microphone. Close it, then try again.': 'Une autre application utilise ce micro. Ferme-la, puis réessaie.',
  'The microphone is only available on localhost or over HTTPS.': 'Le micro ne marche que sur localhost ou en HTTPS.',
  'The microphone was disconnected.': 'Le micro a été débranché.',
  'The microphone signal dropped out during this take.': 'Le signal du micro a sauté pendant cette prise.',
  'This input does not exist on the device.': 'Cette entrée n’existe pas sur l’appareil.',
  'Choose a microphone first.': 'Choisis d’abord un micro.',
  'The sound output does not respond. Check that it is connected, or choose another one.': 'La sortie audio ne répond pas. Vérifie qu’elle est branchée, ou choisis-en une autre.',
  'This browser always plays through the default output of the computer.': 'Ce navigateur passe toujours par la sortie par défaut de l’ordinateur.',
  'The sound was interrupted by the computer.': 'L’ordinateur a coupé le son.',
  'The take is kept up to that point.': 'La prise est gardée jusque-là.',

  // Timing
  'Wait until the delay is measured.': 'Attends que le retard soit mesuré.',
  'Calibrate first.': 'Mesure d’abord le retard.',
  'The microphone sends no sound. Check that it is on, not muted, and chosen as the input.':
    'Le micro n’envoie aucun son. Vérifie qu’il est allumé, pas en sourdine, et choisi comme entrée.',
  'The delay keeps changing from one sound to the next ({n} ms apart). Stay still in a quiet room, then measure again. Bluetooth headphones cannot be measured.':
    'Le retard change d’un son à l’autre ({n} ms d’écart). Reste immobile dans une pièce calme, puis mesure à nouveau. Un casque Bluetooth ne peut pas être mesuré.',
  'The test sounds did not come back to the microphone. Turn up the volume, then hold one earcup against the microphone, or play through your speakers.':
    'Le micro n’a pas entendu les sons de test. Monte le volume, puis colle une oreillette au micro ou passe par tes enceintes.',
  'No test signal detected. Check the volume and the microphone.': 'Signal de test introuvable. Vérifie le volume et le micro.',

  // Recording and editing
  'A recording is already in progress.': 'Un enregistrement est déjà en cours.',
  'There is not enough sound to master yet.': 'Il n’y a pas encore assez de son pour le mastering.',
  'Stop the recording first.': 'Arrête d’abord l’enregistrement.',
  'Wait until the project is open.': 'Attends que le projet soit ouvert.',
  'Unknown track.': 'Piste introuvable.',
  'Unknown clip.': 'Clip introuvable.',
  'Unknown audio.': 'Audio introuvable.',
  'Unknown beat.': 'Beat introuvable.',
  'Unknown take.': 'Prise introuvable.',
  'This clip is too short.': 'Ce clip est trop court.',
  'A project can hold {n} tracks at most.': 'Un projet peut contenir {n} pistes au maximum.',
  'This change was ignored: it contains an invalid value.': 'Modification ignorée : elle contient une valeur non valide.',
  'Pitch correction is not ready.': 'La correction de justesse n’est pas prête.',
  'Pitch correction failed. {reason}': 'La correction de justesse a échoué. {reason}',

  // Import and export
  'A part of Melo Studios could not be loaded. Check your connection, or reload the page: there may be a new version.':
    'Une partie de Melo Studios n’a pas pu se charger. Vérifie ta connexion, ou recharge la page : il y a peut-être une nouvelle version.',
  'This browser cannot create {format} files. Try another format.': 'Ce navigateur ne sait pas créer de fichiers {format}. Essaie un autre format.',
  'This browser cannot read this audio format.': 'Ce navigateur ne sait pas lire ce format audio.',
  'This file contains no audio.': 'Ce fichier ne contient pas de son.',
  'This file is too long.': 'Ce fichier est trop long.',
  'This audio is too long for a WAV file.': 'Cet audio est trop long pour un fichier WAV.',
  'This audio is missing.': 'Cet audio manque.',
  'There is nothing to export yet.': 'Il n’y a encore rien à exporter.',
  'This backup lacks audio that could not be read: {names}.': 'Il manque à cette copie des sons illisibles : {names}.',

  'This project takes a lot of memory, and this page could close by itself. Close other tabs and programs, or delete the tracks you no longer need.':
    'Ce projet prend beaucoup de mémoire, et cette page pourrait se fermer d’elle-même. Ferme d’autres onglets et programmes, ou supprime les pistes dont tu n’as plus besoin.',

  // Saving
  'There is no space left on this device to save the project.': 'Il n’y a plus de place sur cet appareil pour sauvegarder le projet.',
  'There is no space left on this disk to save the project.': 'Il n’y a plus de place sur ce disque pour sauvegarder le projet.',
  'This take is very quiet. Raise the input level of your microphone in the sound settings of your computer, or sing closer to it.': 'Cette prise est très faible. Monte le niveau d’entrée de ton micro dans les réglages son de l’ordinateur, ou chante plus près.',
  'There is little space left on this device: a long take may not be saved.': 'Il reste peu de place sur cet appareil : une longue prise risque de ne pas être sauvegardée.',
  'This take cannot be saved as you go. Keep this page open: it is still in memory.': 'Cette prise ne peut pas être sauvegardée au fur et à mesure. Garde cette page ouverte : elle est encore en mémoire.',
  'This take is already saved.': 'Cette prise est déjà sauvegardée.',
  'Saving was interrupted.': 'La sauvegarde a été interrompue.',

  // Projects
  'Melo Studios was updated in another tab. Reload this page.': 'Melo Studios a été mis à jour dans un autre onglet. Recharge cette page.',
  'This project is open in another tab.': 'Ce projet est ouvert dans un autre onglet.',
  'This project is already open in another tab.': 'Ce projet est déjà ouvert dans un autre onglet.',
  'Open another project before deleting this one.': 'Ouvre un autre projet avant de supprimer celui-ci.',
  'The current project could not be saved. Export it before opening another one.': 'Le projet en cours n’a pas pu être sauvegardé. Exporte-le avant d’en ouvrir un autre.',
  'This project no longer exists on this device.': 'Ce projet n’existe plus sur cet appareil.',
  'This project was made with a newer version of Melo Studios.': 'Ce projet vient d’une version plus récente de Melo Studios.',
  'This is not a Melo Studios project.': 'Ce n’est pas un projet Melo Studios.',
  'This is not a Melo Studios project, or it is damaged.': 'Ce n’est pas un projet Melo Studios, ou il est abîmé.',
  'This project is too large for a single file (4 GB). Choose a folder on your computer to keep it there.':
    'Ce projet est trop gros pour un seul fichier (4 Go). Choisis un dossier sur ton ordinateur pour l’y garder.',
  'Too large.': 'Trop gros.',
  'Not a ZIP file.': 'Ce n’est pas un fichier ZIP.',
  'This file is damaged.': 'Ce fichier est abîmé.',
  'This file is incomplete.': 'Ce fichier est incomplet.',
  'This file uses a compression we cannot read.': 'Ce fichier utilise une compression que nous ne savons pas lire.',
  'The project file is damaged.': 'Le fichier du projet est abîmé.',
  'The project file is damaged: a clip refers to missing audio.': 'Le fichier du projet est abîmé : il manque le son d’un clip.',
  'The project file is damaged: bad identifier.': 'Le fichier du projet est abîmé : identifiant non valide.',
  'The project file is damaged: duplicate identifier.': 'Le fichier du projet est abîmé : identifiant en double.',
  'The project file is damaged: {detail}.': 'Le fichier du projet est abîmé ({detail}).',
  'Some audio is missing on this device: {names}.': 'Des sons manquent sur cet appareil : {names}.',
  'Some audio cannot be read by this browser: {names}.': 'Ce navigateur ne sait pas lire certains sons : {names}.',
  'The files are kept.': 'Les fichiers sont conservés.',

  // Working folder
  'The project folder cannot be found. Has it been moved, or its disk unplugged?': 'Le dossier du projet est introuvable. A-t-il été déplacé, ou son disque débranché ?',
  'The browser no longer has access to the project folder.': 'Le navigateur n’a plus accès au dossier du projet.',
  'The recordings of this project are in the folder next to it. Choose the folder that contains your projects, then open it from the list.':
    'Les prises de ce projet sont dans le dossier à côté de lui. Choisis le dossier qui contient tes projets, puis ouvre-le depuis la liste.',
  'The project is deleted. Its folder "{folder}" stays, because it holds files of yours, such as "{file}".':
    'Le projet est supprimé. Son dossier « {folder} » reste, car il contient des fichiers à toi, par exemple « {file} ».',
  'This project is no longer in the folder.': 'Ce projet n’est plus dans le dossier.',
  'This project is still in the browser. Close it in the other tabs, then choose the folder again.':
    'Ce projet est encore dans le navigateur. Ferme-le dans les autres onglets, puis choisis à nouveau le dossier.',
  'The file "{file}" is damaged. Its recordings are still in "{folder}".': 'Le fichier « {file} » est abîmé. Ses prises sont toujours dans « {folder} ».',
  'This project cannot be read. Delete the folder "{folder}" yourself if you no longer need its recordings.':
    'Ce projet est illisible. Supprime toi-même le dossier « {folder} » si tu n’as plus besoin de ses prises.',
  '"{name}" could not be copied.': '« {name} » n’a pas pu être copié.',
  'Its audio could not be copied.': 'Ses sons n’ont pas pu être copiés.',
  '"{name}" stays in the browser for now. {reason}': '« {name} » reste dans le navigateur pour l’instant. {reason}',
  'The folder keeps its previous name. {reason}': 'Le dossier garde son ancien nom. {reason}',
}
