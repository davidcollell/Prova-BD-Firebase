import { useEffect, useMemo, useRef, useState } from 'react'
import { addDoc, collection, deleteDoc, doc, onSnapshot, query, serverTimestamp, setDoc, updateDoc, where } from 'firebase/firestore'
import { createUserWithEmailAndPassword, signInWithEmailAndPassword, onAuthStateChanged, signOut } from 'firebase/auth'
import { CalendarDays, Users, Stethoscope, LayoutDashboard, Plus, Search, Pencil, Trash2, CheckCircle2, Clock, LogOut, Menu, X, ExternalLink, Download, Upload, MapPin, AlertCircle, ChevronRight, ChevronLeft, CalendarCheck, Palette, Sun, Moon } from 'lucide-react'
import { db, auth, firebaseConfigured } from './firebase'

const dateKey = d => [d.getFullYear(),String(d.getMonth()+1).padStart(2,'0'),String(d.getDate()).padStart(2,'0')].join('-')
const today = () => {
  const d = new Date()
  return [d.getFullYear(), String(d.getMonth()+1).padStart(2,'0'), String(d.getDate()).padStart(2,'0')].join('-')
}
const emptyAppointment = () => ({ membreId:'', metge:'', esp:'', data:today(), hora:'09:00', ubi:'', notes:'', rec:[1440,120], done:false })
const reminders = [{value:10080,label:'1 setmana abans'},{value:1440,label:'1 dia abans'},{value:120,label:'2 hores abans'},{value:30,label:'30 minuts abans'}]
const specialtyPalettes = [{id:'blue',label:'Blau',bg:'#d4e4ff',text:'#174ea6',border:'#8fb6f5'},{id:'red',label:'Vermell',bg:'#ffd9d6',text:'#9f1d16',border:'#f3a29b'},{id:'amber',label:'Taronja',bg:'#ffe7b3',text:'#824600',border:'#e9bf68'},{id:'teal',label:'Turquesa',bg:'#c9f0eb',text:'#08675e',border:'#7bcfc3'},{id:'purple',label:'Lila',bg:'#e2d5ff',text:'#5530a5',border:'#b49ae9'},{id:'green',label:'Verd',bg:'#d1f0d9',text:'#14633c',border:'#91d0a4'},{id:'pink',label:'Rosa',bg:'#ffd8e8',text:'#95164e',border:'#eda0c2'},{id:'slate',label:'Gris',bg:'#dfe4eb',text:'#344054',border:'#aeb8c6'}]
const automaticSpecialtyColor = name => {const value=String(name||'').trim().toLocaleLowerCase('ca');let hash=0;for(let i=0;i<value.length;i++)hash=(hash*31+value.charCodeAt(i))>>>0;return specialtyPalettes[hash%specialtyPalettes.length]}
const eventDate = a => new Date(a.data+'T'+(a.hora||'09:00')+':00')
const icsDate = d => d.toISOString().replace(/[-:]/g,'').replace(/\.\d{3}/,'')
const escapeICS = s => String(s||'').replace(/\\/g,'\\\\').replace(/;/g,'\\;').replace(/,/g,'\\,').replace(/\n/g,'\\n')
function exportICS(a) {
  const start=eventDate(a), end=new Date(start.getTime()+3600000)
  const alarms=(a.rec||[]).map(n=>'BEGIN:VALARM\nTRIGGER:'+(n>=1440?'-P'+Math.floor(n/1440)+'D':'-PT'+n+'M')+'\nACTION:DISPLAY\nDESCRIPTION:Recordatori de cita mèdica\nEND:VALARM').join('\n')
  const lines=['BEGIN:VCALENDAR','VERSION:2.0','PRODID:-//Cites mediques//CA','CALSCALE:GREGORIAN','BEGIN:VEVENT','UID:cita-'+a.id+'@cites-mediques','DTSTAMP:'+icsDate(new Date()),'DTSTART:'+icsDate(start),'DTEND:'+icsDate(end),'SUMMARY:'+escapeICS('Visita mèdica - '+a.metge),'DESCRIPTION:'+escapeICS([a.esp,a.ubi,a.notes].filter(Boolean).join('\n')),'LOCATION:'+escapeICS(a.ubi),alarms,'END:VEVENT','END:VCALENDAR'].filter(Boolean)
  const url=URL.createObjectURL(new Blob([lines.join('\r\n')],{type:'text/calendar;charset=utf-8'}))
  const link=document.createElement('a'); link.href=url; link.download='cita-medica-'+a.data+'.ics'; link.click(); URL.revokeObjectURL(url)
}
function openGoogleCalendar(a) {
  const start=eventDate(a), end=new Date(start.getTime()+3600000)
  const params=new URLSearchParams({action:'TEMPLATE',text:'Visita mèdica - '+a.metge,dates:icsDate(start).replace('Z','')+'/'+icsDate(end).replace('Z',''),details:[a.esp,a.ubi,a.notes].filter(Boolean).join('\n'),location:a.ubi||''})
  window.open('https://calendar.google.com/calendar/render?'+params.toString(),'_blank','noopener,noreferrer')
}

export default function App() {
  const [user,setUser]=useState(null), [authLoading,setAuthLoading]=useState(true), [authMode,setAuthMode]=useState('login')
  const [email,setEmail]=useState(''), [password,setPassword]=useState(''), [authBusy,setAuthBusy]=useState(false)
  const [members,setMembers]=useState([]), [doctors,setDoctors]=useState([]), [appointments,setAppointments]=useState([])
  const [connection,setConnection]=useState('connecting'), [error,setError]=useState(''), [notice,setNotice]=useState('')
  const [tab,setTab]=useState('dashboard'), [mobileMenu,setMobileMenu]=useState(false), [search,setSearch]=useState(''), [memberFilter,setMemberFilter]=useState('all'), [doctorFilter,setDoctorFilter]=useState('all'), [specialtyFilter,setSpecialtyFilter]=useState('all'), [dateFrom,setDateFrom]=useState(''), [dateTo,setDateTo]=useState('')
  const [calendarMonth,setCalendarMonth]=useState(()=>new Date(new Date().getFullYear(),new Date().getMonth(),1)), [selectedDate,setSelectedDate]=useState(today()), [calendarView,setCalendarView]=useState('month')
  const [modal,setModal]=useState(''), [editing,setEditing]=useState(null), [name,setName]=useState(''), [form,setForm]=useState(emptyAppointment), [saving,setSaving]=useState(false), [saveSlow,setSaveSlow]=useState(false)
  const [backupBusy,setBackupBusy]=useState(false)
  const [theme,setTheme]=useState(()=>localStorage.getItem('cites-theme')==='dark'?'dark':'light')
  const [settingsLoaded,setSettingsLoaded]=useState(false)
  const [notificationEnabled,setNotificationEnabled]=useState(()=>localStorage.getItem('cites-notifications-enabled')==='true')
  const [notificationPermission,setNotificationPermission]=useState(()=>typeof Notification!=='undefined'?Notification.permission:'unsupported')
  const [specialtyColors,setSpecialtyColors]=useState(()=>{try{return JSON.parse(localStorage.getItem('cites-specialty-colors')||'{}')}catch{return {}}})
  const backupInputRef=useRef(null)
  const notificationCheckRef=useRef(false)
  // Reutilitza el mateix ID si un desament queda pendent o cal repetir-lo.
  const pendingNameIdsRef=useRef(new Map())
  const pendingNameValuesRef=useRef(new Map())
  const nameWriteBusyRef=useRef(new Set())

  useEffect(()=>{
    document.documentElement.dataset.theme=theme
    localStorage.setItem('cites-theme',theme)
  },[theme])

  useEffect(()=> {
    if(!firebaseConfigured||!auth){setAuthLoading(false);return}
    return onAuthStateChanged(auth,u=>{setUser(u);setAuthLoading(false)})
  },[])
  useEffect(()=>{
    if(!user||!db){setSettingsLoaded(false);return}
    setSettingsLoaded(false)
    const settingsRef=doc(db,'configuracio',user.uid)
    return onSnapshot(settingsRef,snapshot=>{
      if(snapshot.exists()){
        const settings=snapshot.data()
        if(settings.theme==='light'||settings.theme==='dark')setTheme(settings.theme)
        if(settings.specialtyColors&&typeof settings.specialtyColors==='object'&&!Array.isArray(settings.specialtyColors))setSpecialtyColors(settings.specialtyColors)
      }
      setSettingsLoaded(true)
    },e=>{setSettingsLoaded(false);setError(e.code==='permission-denied'?'Cal actualitzar les regles de Firestore per sincronitzar les preferències.':e.message)})
  },[user])

  useEffect(()=>{
    if(!user||!db||!settingsLoaded)return
    setDoc(doc(db,'configuracio',user.uid),{propietari:user.uid,theme,specialtyColors,actualitzatEl:serverTimestamp()},{merge:true}).catch(e=>setError('No s’han pogut sincronitzar les preferències: '+e.message))
  },[user,settingsLoaded,theme,specialtyColors])

  useEffect(()=> {
    if(!user||!db){setMembers([]);setDoctors([]);setAppointments([]);setConnection(firebaseConfigured?'connecting':'missing');return}
    setConnection('connecting')
    const serverReady=new Set()
    const onError=e=>{setConnection('error');setError(e.code==='permission-denied'?'Accés denegat. Cal actualitzar les regles de Firestore.':(e.code||'')+' '+e.message)}
    const unsubs=[['membres',setMembers],['metges',setDoctors],['cites',setAppointments]].map(([col,setter])=>onSnapshot(
      query(collection(db,col),where('propietari','==',user.uid)),
      {includeMetadataChanges:true},
      s=>{
        setter(s.docs.map(d=>({id:d.id,...d.data()})))
        // Només considerem connectat quan Firestore confirma que les dades
        // provenen del servidor, no únicament de la memòria cau del dispositiu.
        if(s.metadata.fromCache){
          serverReady.delete(col)
          setConnection('syncing')
        }else{
          serverReady.add(col)
          setConnection(serverReady.size===3?'connected':'syncing')
        }
      },
      onError
    ))
    return ()=>unsubs.forEach(fn=>fn())
  },[user])

  useEffect(()=>{
    if(!notificationEnabled||notificationPermission!=='granted'||!user||!('serviceWorker' in navigator))return
    let active=true
    const checkReminders=async()=>{
      if(notificationCheckRef.current)return
      notificationCheckRef.current=true
      try{
        const now=new Date()
        const registration=await navigator.serviceWorker.ready
        for(const a of appointments){
          if(!active||a.done)continue
          const appointmentTime=eventDate(a)
          const reminderTime=new Date(appointmentTime.getTime()-24*60*60*1000)
          const key='cites-notification-'+a.id+'-'+a.data+'-'+(a.hora||'09:00')
          if(now>=reminderTime&&now<appointmentTime&&localStorage.getItem(key)!=='sent'){
            const member=a.membreNom||(members.find(m=>m.id===a.membreId)||{}).nom||'Membre'
            await registration.showNotification('Recordatori de cita mèdica',{body:new Date(a.data+'T12:00:00').toLocaleDateString('ca-ES',{weekday:'long',day:'numeric',month:'long'})+' a les '+(a.hora||'09:00')+' · '+member+' · '+a.metge+(a.esp?' · '+a.esp:''),icon:'/pwa-192.svg',badge:'/pwa-192.svg',tag:key})
            localStorage.setItem(key,'sent')
          }
        }
      }catch(e){console.warn('No s’ha pogut mostrar el recordatori.',e)}
      finally{notificationCheckRef.current=false}
    }
    checkReminders()
    const interval=window.setInterval(checkReminders,60000)
    return()=>{active=false;window.clearInterval(interval)}
  },[notificationEnabled,notificationPermission,user,appointments,members])

  async function authenticate(e) {
    e.preventDefault();setError('');setAuthBusy(true)
    try { if(authMode==='register') await createUserWithEmailAndPassword(auth,email.trim(),password); else await signInWithEmailAndPassword(auth,email.trim(),password);setPassword('') }
    catch(e){const msgs={'auth/email-already-in-use':'Aquest correu ja està registrat.','auth/invalid-email':'El correu electrònic no és vàlid.','auth/weak-password':'La contrasenya ha de tenir almenys 6 caràcters.','auth/invalid-credential':'Correu o contrasenya incorrectes.'};setError(msgs[e.code]||e.message)}
    finally{setAuthBusy(false)}
  }
  function flash(s){setNotice(s);window.setTimeout(()=>setNotice(''),5000)}
  async function toggleMobileNotifications(){
    if(notificationEnabled){localStorage.setItem('cites-notifications-enabled','false');setNotificationEnabled(false);flash('Notificacions al mòbil desactivades.');return}
    if(typeof Notification==='undefined'||!('serviceWorker' in navigator)){setError('Aquest navegador no permet mostrar notificacions.');return}
    try{
      const permission=await Notification.requestPermission()
      setNotificationPermission(permission)
      if(permission==='granted'){
        localStorage.setItem('cites-notifications-enabled','true')
        setNotificationEnabled(true)
        flash('Notificacions activades: rebràs un avís 24 hores abans de cada cita mentre l’aplicació estigui oberta.')
      }else if(permission==='denied')setError('Has bloquejat les notificacions. Per activar-les, canvia el permís de notificacions del navegador per a aquest lloc.')
      else setNotice('No s’han concedit permisos per a les notificacions.')
    }catch(e){setError('No s’han pogut activar les notificacions: '+e.message)}
  }
  function exportBackup(){
    if(connection!=='connected'){setError('Espera que les dades estiguin sincronitzades abans de crear la còpia.');return}
    const clean=(item,fields)=>Object.fromEntries(fields.filter(k=>item[k]!==undefined).map(k=>[k,item[k]]))
    const backup={
      format:'cites-mediques-backup',
      version:1,
      exportedAt:new Date().toISOString(),
      userEmail:user.email||'',
      data:{
        membres:members.map(m=>({id:m.id,nom:m.nom})),
        metges:doctors.map(d=>({id:d.id,nom:d.nom})),
        cites:appointments.map(a=>({id:a.id,...clean(a,['membreId','metge','esp','data','hora','ubi','notes','rec','done','membreNom'])}))
      }
    }
    const blob=new Blob([JSON.stringify(backup,null,2)],{type:'application/json;charset=utf-8'})
    const url=URL.createObjectURL(blob)
    const link=document.createElement('a')
    link.href=url
    link.download='cites-mediques-copia-'+today()+'.json'
    link.click()
    URL.revokeObjectURL(url)
    flash('Còpia de seguretat descarregada.')
  }
  async function restoreBackup(e){
    const file=e.target.files?.[0]
    e.target.value=''
    if(!file)return
    if(connection!=='connected'){setError('Espera que les dades estiguin sincronitzades abans de restaurar la còpia.');return}
    setBackupBusy(true);setError('')
    try{
      const backup=JSON.parse(await file.text())
      if(backup?.format!=='cites-mediques-backup'||backup?.version!==1||!backup?.data||!Array.isArray(backup.data.membres)||!Array.isArray(backup.data.metges)||!Array.isArray(backup.data.cites))throw new Error('El fitxer no és una còpia de seguretat vàlida de Cites mèdiques.')
      const valid=(items,required,label)=>{
        const ids=new Set()
        for(const item of items){
          if(!item||typeof item.id!=='string'||!item.id.trim()||ids.has(item.id))throw new Error('Hi ha identificadors incorrectes o repetits a '+label+'.')
          ids.add(item.id)
          for(const key of required)if(typeof item[key]!=='string'||!item[key].trim())throw new Error('Falten dades obligatòries a '+label+'.')
        }
        return ids
      }
      const backupMemberIds=valid(backup.data.membres,['nom'],'membres')
      valid(backup.data.metges,['nom'],'metges')
      valid(backup.data.cites,['membreId','metge','data','hora'],'cites')
      for(const a of backup.data.cites){
        if(!backupMemberIds.has(a.membreId)||! /^\d{4}-\d{2}-\d{2}$/.test(a.data)||! /^\d{2}:\d{2}$/.test(a.hora))throw new Error('La còpia conté una cita amb membre, data o hora no vàlids.')
      }
      const total=backup.data.membres.length+backup.data.metges.length+backup.data.cites.length
      const currentTotal=members.length+doctors.length+appointments.length
      if(!window.confirm('La còpia conté '+backup.data.membres.length+' membres, '+backup.data.metges.length+' metges i '+backup.data.cites.length+' cites.\n\nATENCIÓ: se substituiran les '+currentTotal+' dades actuals del teu compte per les dades de la còpia. Aquesta acció no es pot desfer. Vols continuar?'))return
      const replaceCollection=async(collectionName,currentItems,items,mapper)=>{
        for(const item of currentItems)await deleteDoc(doc(db,collectionName,item.id))
        for(const item of items)await setDoc(doc(db,collectionName,item.id),{...mapper(item),propietari:user.uid,creatEl:serverTimestamp()})
      }
      await replaceCollection('cites',appointments,backup.data.cites,a=>({
        membreId:a.membreId,metge:a.metge,esp:typeof a.esp==='string'?a.esp:'',
        data:a.data,hora:a.hora,ubi:typeof a.ubi==='string'?a.ubi:'',
        notes:typeof a.notes==='string'?a.notes:'',
        rec:Array.isArray(a.rec)?a.rec.filter(n=>Number.isInteger(n)&&n>0):[],
        done:typeof a.done==='boolean'?a.done:false,
        membreNom:typeof a.membreNom==='string'?a.membreNom:''
      }))
      await replaceCollection('metges',doctors,backup.data.metges,m=>({nom:m.nom}))
      await replaceCollection('membres',members,backup.data.membres,m=>({nom:m.nom}))
      flash('Restauració acabada: '+total+' registres restaurats. Les dades anteriors s’han substituït.')
    }catch(err){setError(err instanceof SyntaxError?'No s’ha pogut llegir el fitxer JSON.':err.message)}
    finally{setBackupBusy(false)}
  }
  function nameModal(type,item){setModal(type);setEditing(item?item.id:null);setName(item?item.nom:'')}
  function saveName(e){
    e.preventDefault()
    if(saving||!name.trim())return
    if(!user||!db){setError('La sessió no està preparada. Tanca la sessió i torna a entrar.');return}
    if(typeof navigator!=='undefined'&&!navigator.onLine){setError('No hi ha connexió a Internet. Recupera la connexió i torna-ho a provar.');return}

    const col=modal==='member'?'membres':'metges'
    if(nameWriteBusyRef.current.has(col)){
      setError('Ja hi ha un desament d’aquest tipus pendent de confirmació. Espera que Firebase respongui abans de fer-ne un altre.')
      return
    }

    const cleanName=name.trim()
    const isEditing=Boolean(editing)
    let write
    let recordId=editing
    setSaving(true);setSaveSlow(false);setError('');setNotice('')
    try{
      const payload={nom:cleanName,actualitzatEl:serverTimestamp()}
      if(isEditing){
        write=updateDoc(doc(db,col,recordId),payload)
      }else{
        let pendingId=pendingNameIdsRef.current.get(col)
        const pendingName=pendingNameValuesRef.current.get(col)
        if(pendingId&&pendingName!==cleanName){
          setSaving(false)
          setError('Hi ha un desament anterior que encara no s’ha pogut confirmar. Torna a provar amb el mateix nom o actualitza l’aplicació abans de crear un altre registre.')
          return
        }
        if(!pendingId){
          pendingId=doc(collection(db,col)).id
          pendingNameIdsRef.current.set(col,pendingId)
          pendingNameValuesRef.current.set(col,cleanName)
        }
        recordId=pendingId
        write=setDoc(doc(db,col,recordId),{...payload,propietari:user.uid,creatEl:serverTimestamp()})
      }

      nameWriteBusyRef.current.add(col)
      setModal('');setName('');setEditing(null)
      setNotice((col==='membres'?'Membre':'Metge')+' enviat a Firebase. Esperant confirmació...')
      setSaving(false)

      let settled=false
      const timeoutId=window.setTimeout(()=>{
        if(settled)return
        nameWriteBusyRef.current.delete(col)
        setNotice('')
        setError('Firebase encara no ha confirmat el desament. El registre pot continuar pendent. Si ho tornes a provar, utilitza el mateix nom: l’app reutilitzarà el mateix identificador per evitar duplicats.')
      },15000)

      write.then(()=>{
        settled=true
        window.clearTimeout(timeoutId)
        nameWriteBusyRef.current.delete(col)
        if(!isEditing){
          pendingNameIdsRef.current.delete(col)
          pendingNameValuesRef.current.delete(col)
        }
        flash(col==='membres'?'Membre desat correctament.':'Metge desat correctament.')
      }).catch(e=>{
        settled=true
        window.clearTimeout(timeoutId)
        nameWriteBusyRef.current.delete(col)
        setNotice('')
        const message=e.code==='permission-denied'
          ?'Firestore ha denegat l’operació (permission-denied). Cal revisar les regles actives del projecte Firebase.'
          :e.code==='unavailable'
            ?'Firebase no està disponible (unavailable). Comprova la connexió a Internet. Si el registre apareix a la llista, no el tornis a crear amb un altre nom.'
            :e.code==='unauthenticated'
              ?'La sessió ha caducat (unauthenticated). Torna a iniciar sessió.'
              :(e.code||'Error')+': '+(e.message||'No s’ha pogut desar el registre.')
        setError(message)
      })
    }catch(e){
      nameWriteBusyRef.current.delete(col)
      setError((e.code||'Error')+': '+(e.message||'No s’ha pogut iniciar el desament.'))
      setSaving(false);setSaveSlow(false)
    }
  }
  async function removeName(type,item){
    if(type==='member'&&appointments.some(a=>a.membreId===item.id)){setError('Aquest membre té cites associades. Elimina o modifica primer les cites.');return}
    if(type==='doctor'&&appointments.some(a=>a.metge===item.nom)){setError('Aquest metge té cites associades. Modifica o elimina primer les cites.');return}
    if(!window.confirm('Vols eliminar «'+item.nom+'»?'))return
    try{await deleteDoc(doc(db,type==='member'?'membres':'metges',item.id));flash('Element eliminat.')}catch(e){setError(e.message)}
  }
  function openAppointment(a){
    setError('');setSaveSlow(false)
    setEditing(a?a.id:null)
    setForm(a?{membreId:a.membreId||'',metge:a.metge||'',esp:a.esp||'',data:a.data||today(),hora:a.hora||'09:00',ubi:a.ubi||'',notes:a.notes||'',rec:a.rec||[1440,120],done:!!a.done}:emptyAppointment())
    setModal('appointment')
  }
  async function saveAppointment(e){
    e.preventDefault()
    if(saving)return
    if(!form.membreId||!form.metge.trim()||!form.data||!form.hora){setError('Cal indicar membre, metge, data i hora.');return}
    if(typeof navigator!=='undefined'&&!navigator.onLine){setError('No hi ha connexió a Internet. Recupera la connexió i torna-ho a provar.');return}
    setSaving(true);setSaveSlow(false);setError('')
    const member=members.find(m=>m.id===form.membreId)
    const payload={...form,metge:form.metge.trim(),esp:form.esp.trim(),ubi:form.ubi.trim(),notes:form.notes.trim(),membreNom:member?member.nom:'',actualitzatEl:serverTimestamp()}
    try{
      const write=editing?updateDoc(doc(db,'cites',editing),payload):addDoc(collection(db,'cites'),{...payload,propietari:user.uid,creatEl:serverTimestamp()})
      // Firestore mostra els canvis localment abans de rebre la confirmació del servidor.
      // Tanquem el formulari immediatament i deixem la confirmació en segon pla.
      setModal('');setEditing(null);setSaving(false);setSaveSlow(false)
      setNotice('Cita incorporada a l’agenda. Confirmant el desament...')
      write.then(()=>{
        flash('Cita desada correctament.')
      }).catch(e=>{
        setNotice('')
        const message=e.code==='permission-denied'?'No tens permisos per desar aquesta cita. Comprova les regles de Firestore.':e.code==='unavailable'?'Firebase no ha pogut confirmar el desament. Comprova la connexió abans de tornar-ho a provar.':e.message||'No s’ha pogut desar la cita.'
        setError(message)
      })
    }catch(e){
      const message=e.code==='permission-denied'?'No tens permisos per desar aquesta cita. Comprova les regles de Firestore.':e.code==='unavailable'?'No s’ha pogut contactar amb Firebase. Comprova la connexió i torna-ho a provar.':e.message||'No s’ha pogut desar la cita.'
      setError(message)
      setSaving(false);setSaveSlow(false)
    }
  }
  async function toggleDone(a){try{await updateDoc(doc(db,'cites',a.id),{done:!a.done,actualitzatEl:serverTimestamp()});flash(a.done?'Cita reoberta.':'Cita marcada com a completada.')}catch(e){setError(e.message)}}
  async function removeAppointment(a){if(!window.confirm('Vols eliminar aquesta cita?'))return;try{await deleteDoc(doc(db,'cites',a.id));flash('Cita eliminada.')}catch(e){setError(e.message)}}

  const sorted=useMemo(()=>appointments.slice().sort((a,b)=>(a.data+a.hora).localeCompare(b.data+b.hora)),[appointments])
  const upcoming=sorted.filter(a=>!a.done&&(a.data+(a.hora||'00:00'))>=today()+'00:00')
  const reminderLimit=(()=>{const d=new Date();d.setDate(d.getDate()+7);return dateKey(d)})()
  const reminderAppointments=upcoming.filter(a=>a.data>=today()&&a.data<=reminderLimit)
  const history=sorted.filter(a=>a.done||(a.data+(a.hora||'00:00'))<today()+'00:00')
  const specialties=useMemo(()=>Array.from(new Set(appointments.map(a=>(a.esp||'').trim()).filter(Boolean)).values()).sort((a,b)=>a.localeCompare(b,'ca')),[appointments])
  const colorForSpecialty = specialty => specialtyPalettes.find(p=>p.id===specialtyColors[String(specialty||'').trim()])||automaticSpecialtyColor(specialty)
  function updateSpecialtyColor(specialty,color){const next={...specialtyColors};if(color==='auto')delete next[specialty];else next[specialty]=color;setSpecialtyColors(next);localStorage.setItem('cites-specialty-colors',JSON.stringify(next))}
  const shown=(tab==='history'?history:upcoming).filter(a=>{
    const mn=a.membreNom||(members.find(m=>m.id===a.membreId)||{}).nom||''
    const textMatch=[mn,a.metge,a.esp,a.ubi,a.notes].join(' ').toLowerCase().includes(search.toLowerCase())
    return textMatch
      &&(memberFilter==='all'||a.membreId===memberFilter)
      &&(doctorFilter==='all'||a.metge===doctorFilter)
      &&(specialtyFilter==='all'||(a.esp||'').trim()===specialtyFilter)
      &&(!dateFrom||a.data>=dateFrom)
      &&(!dateTo||a.data<=dateTo)
  })
  function resetAppointmentFilters(){setSearch('');setMemberFilter('all');setDoctorFilter('all');setSpecialtyFilter('all');setDateFrom('');setDateTo('')}
  const monthStart=new Date(calendarMonth.getFullYear(),calendarMonth.getMonth(),1)
  const calendarOffset=(monthStart.getDay()+6)%7
  const calendarStart=new Date(monthStart.getFullYear(),monthStart.getMonth(),1-calendarOffset)
  const calendarDays=Array.from({length:42},(_,i)=>new Date(calendarStart.getFullYear(),calendarStart.getMonth(),calendarStart.getDate()+i))
  const selectedDayAppointments=appointments.filter(a=>a.data===selectedDate).sort((a,b)=>(a.hora||'').localeCompare(b.hora||''))
  const selectedDateObject=new Date(selectedDate+'T12:00:00')
  const weekStart=new Date(selectedDateObject.getFullYear(),selectedDateObject.getMonth(),selectedDateObject.getDate()-((selectedDateObject.getDay()+6)%7))
  const weekDays=Array.from({length:7},(_,i)=>new Date(weekStart.getFullYear(),weekStart.getMonth(),weekStart.getDate()+i))
  function changeCalendarMonth(offset){const next=new Date(calendarMonth.getFullYear(),calendarMonth.getMonth()+offset,1);setCalendarMonth(next);setSelectedDate(dateKey(next))}
  function changeCalendarWeek(offset){const next=new Date(weekStart.getFullYear(),weekStart.getMonth(),weekStart.getDate()+offset*7);setSelectedDate(dateKey(next));setCalendarMonth(new Date(next.getFullYear(),next.getMonth(),1))}
  function goToCalendarToday(){const now=new Date();setCalendarMonth(new Date(now.getFullYear(),now.getMonth(),1));setSelectedDate(today())}
  const nav=[{id:'dashboard',label:'Resum',icon:LayoutDashboard},{id:'calendar',label:'Calendari',icon:CalendarDays},{id:'appointments',label:'Properes cites',icon:CalendarDays,count:upcoming.length},{id:'history',label:'Historial',icon:CalendarCheck,count:history.length},{id:'members',label:'Membres',icon:Users,count:members.length},{id:'doctors',label:'Metges',icon:Stethoscope,count:doctors.length},{id:'backup',label:'Còpia de seguretat',icon:Download},{id:'specialtyColors',label:'Colors per especialitat',icon:Palette}]

  if(authLoading)return <div className="loading-screen">Comprovant la sessió...</div>
  if(!user)return <div className="auth-screen"><form className="auth-card" onSubmit={authenticate}><div className="auth-logo"><CalendarDays size={27}/></div><h1>Cites mèdiques</h1><p>Gestiona les visites mèdiques en un únic lloc.</p><label>Correu electrònic<input type="email" value={email} onChange={e=>setEmail(e.target.value)} required autoComplete="email"/></label><label>Contrasenya<input type="password" value={password} onChange={e=>setPassword(e.target.value)} required minLength={6} autoComplete={authMode==='login'?'current-password':'new-password'}/></label>{error&&<div className="inline-error">{error}</div>}<button className="primary-button full" disabled={authBusy}>{authBusy?'Un moment...':authMode==='login'?'Iniciar sessió':'Crear compte'}</button><button type="button" className="link-button full" onClick={()=>{setAuthMode(authMode==='login'?'register':'login');setError('')}}>{authMode==='login'?'Encara no tens compte? Crear-ne un':'Ja tens compte? Iniciar sessió'}</button></form></div>

  return <div className={'app-shell medical-app '+(theme==='dark'?'theme-dark':'theme-light')}>
    <aside className={'sidebar '+(mobileMenu?'open':'')}><div className="brand"><div className="brand-mark"><CalendarDays size={21}/></div><div><strong>Cites mèdiques</strong><small>Gestió personal de salut</small></div></div><div className="nav-label">GESTIÓ</div><nav>{nav.map(n=><button key={n.id} className={'nav-item '+(tab===n.id?'selected':'')} onClick={()=>{setTab(n.id);setMobileMenu(false);setSearch('')}}><n.icon size={18}/>{n.label}{n.count!==undefined&&<span className="nav-count">{n.count}</span>}</button>)}</nav><div className="sidebar-bottom"><div className="connection-card"><div className="connection-title"><span className={'status-dot '+connection}></span> Connexió Firebase</div><p>{connection==='connected'?'Servidor sincronitzat':connection==='syncing'?'Sincronitzant amb el servidor...':connection==='connecting'?'Connectant...':connection==='missing'?'Cal configurar Firebase':'Error de connexió'}</p></div><div className="sidebar-foot"><span>{user.email}</span><button className="logout-button" onClick={()=>signOut(auth)}><LogOut size={14}/> Sortir</button></div></div></aside>
    <main className="main-area"><header className="topbar"><button className="icon-button mobile-only" onClick={()=>setMobileMenu(!mobileMenu)} aria-label="Menú">{mobileMenu?<X size={20}/>:<Menu size={20}/>}</button><div className="breadcrumb">Cites mèdiques <span>/</span> <strong>{(nav.find(n=>n.id===tab)||{}).label}</strong></div><div className="topbar-right"><div className={'connection-pill '+connection}><span className="status-dot"></span>{connection==='connected'?'En línia':connection==='syncing'?'Sincronitzant':connection==='connecting'?'Connectant':'Error'}</div><span className="user-email">{user.email}</span><div className="theme-switch" role="group" aria-label="Tema de l'aplicació"><button type="button" className={theme==='light'?'active':''} onClick={()=>setTheme('light')} aria-pressed={theme==='light'} title="Tema clar"><Sun size={15}/><span>Clar</span></button><button type="button" className={theme==='dark'?'active':''} onClick={()=>setTheme('dark')} aria-pressed={theme==='dark'} title="Tema fosc"><Moon size={15}/><span>Fosc</span></button></div></div></header>
      <div className="content">
        {error&&<div className="alert danger"><AlertCircle size={18}/><span>{error}</span><button className="icon-button" onClick={()=>setError('')}><X size={16}/></button></div>}{notice&&<div className="alert success"><CheckCircle2 size={18}/>{notice}</div>}
        {tab==='dashboard'&&<><div className="page-heading"><div><div className="eyebrow">PANELL PERSONAL</div><h1>Resum de les cites</h1><p>Consulta les visites pendents i l'activitat mèdica.</p></div><button className="primary-button" onClick={()=>openAppointment(null)} disabled={!members.length}><Plus size={17}/> Nova cita</button></div><div className="stats-grid"><Stat icon={Users} label="Membres" value={members.length} note="Persones gestionades"/><Stat icon={CalendarDays} label="Properes cites" value={upcoming.length} note="Visites pendents"/><Stat icon={CheckCircle2} label="Completades" value={appointments.filter(a=>a.done).length} note="Visites realitzades"/><Stat icon={Stethoscope} label="Metges" value={doctors.length} note="Professionals guardats"/></div><section className="panel recent-panel reminder-panel"><div className="panel-heading"><div><h2>Avisos i recordatoris</h2><p>Cites pendents d'avui i dels pròxims 7 dies</p></div><div className="reminder-controls"><span className="reminder-total">{reminderAppointments.length}</span><button className="secondary-button" type="button" onClick={toggleMobileNotifications}>{notificationEnabled?'Desactivar avisos':'Activar avisos al mòbil'}</button></div></div><p className="reminder-notification-note">{notificationEnabled?'Avís activat: 24 hores abans de cada cita.':'Activa les notificacions per rebre un avís 24 hores abans de cada cita.'}{notificationPermission==='denied'?' Cal permetre les notificacions a la configuració del navegador.':''}</p>{reminderAppointments.length?<div className="medical-list">{reminderAppointments.map(a=><AppointmentRow key={a.id} a={a} members={members} edit={openAppointment} done={toggleDone} remove={removeAppointment} colorForSpecialty={colorForSpecialty}/>)}</div>:<div className="reminder-empty"><CheckCircle2 size={20}/><span>No tens cites programades per als pròxims 7 dies.</span></div>}</section><section className="panel recent-panel"><div className="panel-heading"><div><h2>Properes visites</h2><p>Les cites pendents ordenades per data</p></div><button className="text-button" onClick={()=>setTab('appointments')}>Veure totes <ChevronRight size={15}/></button></div>{upcoming.length?<div className="medical-list">{upcoming.slice(0,6).map(a=><AppointmentRow key={a.id} a={a} members={members} edit={openAppointment} done={toggleDone} remove={removeAppointment} colorForSpecialty={colorForSpecialty}/>)}</div>:<Empty icon={CalendarDays} title="No tens cites pendents" text="Afegeix una cita per començar a organitzar les visites." action={()=>openAppointment(null)} disabled={!members.length}/>}</section></>}
        {tab==='calendar'&&<><div className="page-heading"><div><div className="eyebrow">AGENDA MÈDICA</div><h1>Calendari mensual</h1><p>Consulta les cites de cada membre i dia.</p></div><button className="primary-button" onClick={()=>openAppointment(null)} disabled={!members.length}><Plus size={17}/> Nova cita</button></div><section className="panel calendar-panel"><div className="calendar-toolbar"><button className="secondary-button calendar-today" onClick={goToCalendarToday}>Avui</button><div className="calendar-month-controls"><button className="icon-button" onClick={()=>calendarView==='month'?changeCalendarMonth(-1):changeCalendarWeek(-1)} aria-label={calendarView==='month'?'Mes anterior':'Setmana anterior'}><ChevronLeft size={20}/></button><h2>{calendarView==='month'?calendarMonth.toLocaleDateString('ca-ES',{month:'long',year:'numeric'}):weekDays[0].toLocaleDateString('ca-ES',{day:'numeric',month:'short'})+' – '+weekDays[6].toLocaleDateString('ca-ES',{day:'numeric',month:'short',year:'numeric'})}</h2><button className="icon-button" onClick={()=>calendarView==='month'?changeCalendarMonth(1):changeCalendarWeek(1)} aria-label={calendarView==='month'?'Mes següent':'Setmana següent'}><ChevronRight size={20}/></button></div><div className="calendar-view-switch"><button className={calendarView==='month'?'active':''} onClick={()=>setCalendarView('month')}>Mes</button><button className={calendarView==='week'?'active':''} onClick={()=>setCalendarView('week')}>Setmana</button></div></div>{calendarView==='month'?<div className="calendar-grid">{['Dl','Dt','Dc','Dj','Dv','Ds','Dg'].map(d=><div className="calendar-weekday" key={d}>{d}</div>)}{calendarDays.map(day=>{const key=dateKey(day),dayItems=appointments.filter(a=>a.data===key),count=dayItems.length,daySpecialties=Array.from(new Set(dayItems.map(a=>(a.esp||'').trim()).filter(Boolean))).slice(0,4);return <button key={key} className={'calendar-day '+(day.getMonth()!==calendarMonth.getMonth()?'outside-month ':'')+(key===today()?'is-today ':'')+(key===selectedDate?'is-selected ':'')+(count?'has-appointments':'')} onClick={()=>setSelectedDate(key)} aria-label={day.toLocaleDateString('ca-ES',{dateStyle:'full'})+(count?', '+count+' cites':'') }><span className="calendar-day-number">{day.getDate()}</span>{count>0&&<span className="calendar-day-count">{count} {count===1?'cita':'cites'}</span>}{daySpecialties.length>0&&<span className="calendar-specialty-dots">{daySpecialties.map(s=><i key={s} title={s} style={{backgroundColor:colorForSpecialty(s).text}}/>)}</span>}</button>})}</div>:<div className="calendar-week-grid">{['Dl','Dt','Dc','Dj','Dv','Ds','Dg'].map((label,i)=>{const day=weekDays[i],key=dateKey(day),dayAppointments=appointments.filter(a=>a.data===key).sort((a,b)=>(a.hora||'').localeCompare(b.hora||''));return <button key={key} className={'calendar-day week-day '+(key===today()?'is-today ':'')+(key===selectedDate?'is-selected ':'')+(dayAppointments.length?'has-appointments':'')} onClick={()=>setSelectedDate(key)} aria-label={day.toLocaleDateString('ca-ES',{dateStyle:'full'})+', '+dayAppointments.length+' cites'}><span className="calendar-week-label">{label}</span><span className="calendar-day-number">{day.getDate()}</span>{dayAppointments.length>0?<span className="calendar-week-appointments">{dayAppointments.slice(0,3).map(a=>{const color=a.esp?colorForSpecialty(a.esp):null;return <span key={a.id} style={color?{backgroundColor:color.bg,color:color.text,borderLeft:'3px solid '+color.text}:undefined}>{a.hora} · {a.metge}</span>})}{dayAppointments.length>3&&<small>+{dayAppointments.length-3} més</small>}</span>:<span className="calendar-week-no-appointments">Sense cites</span>}</button>})}</div>}<div className="calendar-legend"><span><i className="calendar-legend-dot"></i> Dia amb cites</span><span><i className="calendar-today-dot"></i> Avui</span></div></section><section className="panel calendar-selected-panel"><div className="panel-heading"><div><h2>{new Date(selectedDate+'T12:00:00').toLocaleDateString('ca-ES',{weekday:'long',day:'numeric',month:'long',year:'numeric'})}</h2><p>{selectedDayAppointments.length} {selectedDayAppointments.length===1?'cita programada':'cites programades'}</p></div><button className="text-button" onClick={()=>{setForm({...emptyAppointment(),data:selectedDate});setEditing(null);setModal('appointment')}} disabled={!members.length}><Plus size={15}/> Afegir en aquest dia</button></div>{selectedDayAppointments.length?<div className="medical-list">{selectedDayAppointments.map(a=><AppointmentRow key={a.id} a={a} members={members} edit={openAppointment} done={toggleDone} remove={removeAppointment} colorForSpecialty={colorForSpecialty}/>)}</div>:<div className="calendar-empty"><CalendarDays size={24}/><strong>No hi ha cites aquest dia</strong><span>Selecciona un altre dia o afegeix-hi una visita.</span></div>}</section></>}
        {(tab==='appointments'||tab==='history')&&<><div className="page-heading"><div><div className="eyebrow">{tab==='history'?'REGISTRE DE VISITES':'AGENDA MÈDICA'}</div><h1>{tab==='history'?'Historial de cites':'Properes cites'}</h1><p>{tab==='history'?'Visites completades i cites anteriors.':'Totes les visites mèdiques pendents.'}</p></div><button className="primary-button" onClick={()=>openAppointment(null)} disabled={!members.length}><Plus size={17}/> Nova cita</button></div><section className="panel table-panel"><div className="toolbar advanced-toolbar"><div className="search-box"><Search size={17}/><input value={search} onChange={e=>setSearch(e.target.value)} placeholder="Cerca per metge, membre, ubicació..."/></div><div className="filter-box"><Users size={15}/><select aria-label="Filtrar per membre" value={memberFilter} onChange={e=>setMemberFilter(e.target.value)}><option value="all">Tots els membres</option>{members.map(m=><option key={m.id} value={m.id}>{m.nom}</option>)}</select></div><div className="filter-box"><Stethoscope size={15}/><select aria-label="Filtrar per metge" value={doctorFilter} onChange={e=>setDoctorFilter(e.target.value)}><option value="all">Tots els metges</option>{doctors.map(d=><option key={d.id} value={d.nom}>{d.nom}</option>)}</select></div><div className="filter-box"><select aria-label="Filtrar per especialitat" value={specialtyFilter} onChange={e=>setSpecialtyFilter(e.target.value)}><option value="all">Totes les especialitats</option>{specialties.map(s=><option key={s} value={s}>{s}</option>)}</select></div><label className="date-filter">Des de<input aria-label="Data inicial" type="date" value={dateFrom} onChange={e=>setDateFrom(e.target.value)}/></label><label className="date-filter">Fins a<input aria-label="Data final" type="date" min={dateFrom||undefined} value={dateTo} onChange={e=>setDateTo(e.target.value)}/></label><button className="clear-filters" onClick={resetAppointmentFilters} type="button">Netejar filtres</button><span className="results-count">{shown.length} cites</span></div>{shown.length?<div className="medical-list">{shown.map(a=><AppointmentRow key={a.id} a={a} members={members} edit={openAppointment} done={toggleDone} remove={removeAppointment} colorForSpecialty={colorForSpecialty}/>)}</div>:<Empty icon={CalendarDays} title="No hi ha cites per mostrar" text="Prova de canviar la cerca o afegeix una nova cita." action={()=>openAppointment(null)} disabled={!members.length}/>}</section></>}
        {tab==='specialtyColors'&&<><div className="page-heading"><div><div className="eyebrow">PERSONALITZACIÓ</div><h1>Colors per especialitat</h1><p>Identifica ràpidament cada tipus de visita al calendari i a les llistes.</p></div><button className="secondary-button" onClick={()=>{setSpecialtyColors({});localStorage.removeItem('cites-specialty-colors')}}>Restablir colors</button></div><section className="panel specialty-settings">{specialties.length?specialties.map(specialty=>{const color=colorForSpecialty(specialty);return <div className="specialty-setting-row" key={specialty}><div className="specialty-setting-name"><span className="specialty-swatch" style={{backgroundColor:color.bg,borderColor:color.border}}></span><strong>{specialty}</strong></div><select aria-label={'Color de '+specialty} value={specialtyColors[specialty]||'auto'} onChange={e=>updateSpecialtyColor(specialty,e.target.value)}><option value="auto">Automàtic</option>{specialtyPalettes.map(p=><option key={p.id} value={p.id}>{p.label}</option>)}</select></div>}):<div className="empty-state"><div className="empty-icon"><Palette size={22}/></div><h3>Encara no hi ha especialitats</h3><p>Afegeix una especialitat en crear o editar una cita. Apareixerà aquí automàticament.</p></div>}<p className="specialty-settings-note">Les especialitats noves reben un color automàtic. Pots canviar-lo en qualsevol moment; la selecció es desa al teu compte i se sincronitza amb els altres dispositius.</p></section></>}
        {tab==='backup'&&<><div className="page-heading"><div><div className="eyebrow">PROTECCIÓ DE DADES</div><h1>Còpia de seguretat</h1><p>Desa o recupera les dades de la teva agenda mèdica.</p></div></div><div className="backup-grid"><section className="panel backup-card"><div className="backup-icon"><Download size={22}/></div><h2>Exportar còpia</h2><p>Descarrega un fitxer JSON amb tots els membres, metges i cites del teu compte.</p><div className="backup-counts"><span><strong>{members.length}</strong> membres</span><span><strong>{doctors.length}</strong> metges</span><span><strong>{appointments.length}</strong> cites</span></div><button className="primary-button" onClick={exportBackup} disabled={connection!=='connected'}><Download size={16}/> Descarregar còpia</button></section><section className="panel backup-card"><div className="backup-icon"><Upload size={22}/></div><h2>Restaurar còpia</h2><p>Selecciona una còpia JSON creada amb Cites mèdiques. Les dades actuals de membres, metges i cites se substituiran per les de la còpia.</p><input ref={backupInputRef} className="backup-file-input" type="file" accept=".json,application/json" onChange={restoreBackup}/><button className="secondary-button" onClick={()=>backupInputRef.current?.click()} disabled={backupBusy||connection!=='connected'}><Upload size={16}/>{backupBusy?'Restaurant...':'Seleccionar fitxer'}</button><small className="backup-note">La restauració conserva els identificadors originals perquè les cites continuïn vinculades als membres correctes.</small></section></div></>}
        {tab==='members'&&<Directory title="Membres" subtitle="Persones per a les quals gestiones les visites mèdiques." icon={Users} items={members} add={()=>nameModal('member')} edit={m=>nameModal('member',m)} remove={m=>removeName('member',m)} empty="Encara no has afegit cap membre."/>}
        {tab==='doctors'&&<Directory title="Metges" subtitle="Llista de metges i professionals sanitaris." icon={Stethoscope} items={doctors} add={()=>nameModal('doctor')} edit={m=>nameModal('doctor',m)} remove={m=>removeName('doctor',m)} empty="Encara no has afegit cap metge."/>}
      </div></main>
    {modal&&<div className="modal-backdrop" onMouseDown={e=>{if(!saving&&e.target===e.currentTarget)setModal('')}}>{modal==='appointment'?<form className="modal medical-modal" onSubmit={saveAppointment}><div className="modal-head"><div><div className="eyebrow">AGENDA MÈDICA</div><h2>{editing?'Editar cita':'Nova cita mèdica'}</h2></div><button type="button" className="icon-button" disabled={saving} onClick={()=>setModal('')}><X size={19}/></button></div>{error&&<div className="inline-error" role="alert">{error}</div>}{saving&&saveSlow&&<div className="save-pending" role="status">El desament encara està pendent de confirmació del servidor. No tornis a prémer «Desar»; l’app t’avisarà quan acabi.</div>}<label>Membre<select required value={form.membreId} onChange={e=>setForm(f=>({...f,membreId:e.target.value}))}><option value="">Selecciona un membre</option>{members.map(m=><option key={m.id} value={m.id}>{m.nom}</option>)}</select></label><label>Metge<select required value={form.metge} onChange={e=>setForm(f=>({...f,metge:e.target.value}))}><option value="">Selecciona un metge</option>{doctors.map(d=><option key={d.id} value={d.nom}>{d.nom}</option>)}</select>{!doctors.length&&<small>Afegeix primer un metge a l'apartat Metges.</small>}</label><label>Especialitat<input value={form.esp} onChange={e=>setForm(f=>({...f,esp:e.target.value}))} placeholder="Ex. Cardiologia"/></label><div className="form-row"><label>Data<input type="date" required value={form.data} onChange={e=>setForm(f=>({...f,data:e.target.value}))}/></label><label>Hora<input type="time" required value={form.hora} onChange={e=>setForm(f=>({...f,hora:e.target.value}))}/></label></div><label>Ubicació<input value={form.ubi} onChange={e=>setForm(f=>({...f,ubi:e.target.value}))} placeholder="Centre mèdic o adreça"/></label><label>Observacions<textarea rows="3" value={form.notes} onChange={e=>setForm(f=>({...f,notes:e.target.value}))} placeholder="Informació addicional..."/></label><fieldset className="reminder-field"><legend>Recordatoris</legend>{reminders.map(r=><label className="check-option" key={r.value}><input type="checkbox" checked={form.rec.includes(r.value)} onChange={e=>setForm(f=>({...f,rec:e.target.checked?[...f.rec,r.value]:f.rec.filter(v=>v!==r.value)}))}/>{r.label}</label>)}</fieldset><div className="modal-actions"><button type="button" className="secondary-button" disabled={saving} onClick={()=>setModal('')}>Cancel·lar</button><button className="primary-button" disabled={saving||!members.length}>{saving?'Desant...':'Desar cita'}</button></div></form>:<form className="modal name-modal" onSubmit={saveName}><div className="modal-head"><div><div className="eyebrow">GESTIÓ</div><h2>{editing?'Editar':'Afegir'} {modal==='member'?'membre':'metge'}</h2></div><button type="button" className="icon-button" disabled={saving} onClick={()=>setModal('')}><X size={19}/></button></div>{error&&<div className="inline-error" role="alert">{error}</div>}{saving&&saveSlow&&<div className="save-pending" role="status">El desament continua en curs. Firebase encara no ha confirmat l’operació; no tornis a prémer «Desar» ni tanquis aquesta finestra.</div>}<label>Nom<input autoFocus value={name} onChange={e=>setName(e.target.value)} required placeholder="Escriu el nom"/></label><div className="modal-actions"><button type="button" className="secondary-button" disabled={saving} onClick={()=>setModal('')}>Cancel·lar</button><button className="primary-button" disabled={saving||!name.trim()}>{saving?'Desant...':'Desar'}</button></div></form>}</div>}
  </div>
}

function Stat({icon:Icon,label,value,note}){return <div className="stat-card"><div className="stat-top"><span className="stat-icon"><Icon size={19}/></span><span className="stat-label">{label}</span></div><div className="stat-value">{value}</div><div className="stat-note">{note}</div></div>}
function Empty({icon:Icon,title,text,action,disabled}){return <div className="empty-state"><div className="empty-icon"><Icon size={22}/></div><h3>{title}</h3><p>{text}</p><button className="primary-button" onClick={action} disabled={disabled}><Plus size={15}/> Afegir</button></div>}
function Directory({title,subtitle,icon:Icon,items,add,edit,remove,empty}){return <><div className="page-heading"><div><div className="eyebrow">GESTIÓ DE DADES</div><h1>{title}</h1><p>{subtitle}</p></div><button className="primary-button" onClick={add}><Plus size={17}/> Afegir {title==='Metges'?'metge':'membre'}</button></div><section className="panel directory-panel">{items.length?items.map(item=><div className="directory-row" key={item.id}><div className="directory-avatar"><Icon size={18}/></div><strong>{item.nom}</strong><div className="row-actions"><button className="icon-button" onClick={()=>edit(item)} aria-label="Editar"><Pencil size={16}/></button><button className="icon-button delete-button" onClick={()=>remove(item)} aria-label="Eliminar"><Trash2 size={16}/></button></div></div>):<div className="empty-state"><div className="empty-icon"><Icon size={22}/></div><h3>{empty}</h3><p>Pots afegir registres amb el botó superior.</p></div>}</section></>}
function AppointmentRow({a,members,edit,done,remove,colorForSpecialty}){const member=a.membreNom||(members.find(m=>m.id===a.membreId)||{}).nom||'Membre eliminat';const color=a.esp?colorForSpecialty(a.esp):null;return <article className={'appointment-row '+(a.done?'completed':'')}><div className="appointment-date"><strong>{new Date(a.data+'T12:00:00').getDate()}</strong><span>{new Date(a.data+'T12:00:00').toLocaleDateString('ca-ES',{month:'short'})}</span></div><div className="appointment-info"><strong>{a.metge}</strong><span>{member}</span>{color&&<span className="specialty-tag" style={{backgroundColor:color.bg,color:color.text,borderColor:color.border}}>{a.esp}</span>}<small><Clock size={13}/> {a.hora} {a.ubi?<><MapPin size={13}/> {a.ubi}</>:null}</small>{a.notes&&<p>{a.notes}</p>}</div><div className="appointment-actions"><button className="icon-button" onClick={()=>openGoogleCalendar(a)} title="Afegir a Google Calendar"><ExternalLink size={16}/></button><button className="icon-button" onClick={()=>exportICS(a)} title="Descarregar calendari"><Download size={16}/></button><button className="icon-button" onClick={()=>edit(a)} title="Editar"><Pencil size={16}/></button><button className="icon-button" onClick={()=>done(a)} title={a.done?'Reobrir':'Marcar completada'}><CheckCircle2 size={17}/></button><button className="icon-button delete-button" onClick={()=>remove(a)} title="Eliminar"><Trash2 size={16}/></button></div></article>}
