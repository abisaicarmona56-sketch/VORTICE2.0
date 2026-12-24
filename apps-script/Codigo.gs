/**
 * Apps Script del punto de venta Vórtice.
 *
 * Organización de los datos:
 *  - Este archivo (donde vive el script) es el ARCHIVO MAESTRO: guarda el Inventario.
 *  - Cada mes se crea automáticamente un archivo nuevo "Vórtice - <Mes> <Año>"
 *    en la misma carpeta de Drive, con:
 *      · una pestaña de ventas por semana (lunes a domingo), ej. "Semana 2 (07-13 Dic)"
 *      · una pestaña "Gastos" con todos los gastos del mes
 *
 * Insumos (vasos, tapas, popotes, charolas, fajillas): la hoja "Insumos" del archivo
 * maestro. Cada venta los descuenta según el producto. Cuando un insumo llega a 20 o
 * menos se manda un correo al gerente (una sola vez hasta que se vuelva a surtir).
 * Para recibir los correos, agrega la propiedad CORREO_GERENTE en las propiedades del
 * script y ejecuta una vez probarAvisoGerente para autorizar el envío.
 *
 * En el archivo maestro también viven:
 *      · "Comandas": pedidos en preparación, compartidos entre todos los dispositivos
 *      · "Clientes": tarjeta de lealtad (beta) por número de teléfono
 * En cada archivo del mes se genera la pestaña "Resumen del mes" (botón en la página
 * o automático cada noche si ejecutas una vez instalarResumenDiario).
 *
 * Diseño de las hojas: las pestañas nuevas ya nacen con los colores y formatos de Vórtice.
 * Para dárselos a las que ya existían, ejecuta una vez darFormatoProfesional desde el
 * editor. No cambia ningún dato.
 *
 * Clave de acceso (opcional, recomendada):
 *  Configuración del proyecto ⚙️ → Propiedades de la secuencia de comandos →
 *  agrega la propiedad CLAVE_ACCESO con la clave que quieras.
 *  Si no existe, el script funciona sin clave como antes.
 *
 * Contraseña de gerente (opcional): agrega la propiedad CLAVE_GERENTE. Con ella,
 * las pestañas Caja, Inventario e Insumos piden contraseña, y el servidor
 * rechaza el corte, los gastos, el resumen y los ajustes sin ella.
 */

const HOJA_INVENTARIO = "Inventario";
const HOJA_GASTOS = "Gastos";
const ZONA_HORARIA = "America/Mexico_City";
const PREFIJO_ARCHIVO = "Vórtice - ";
const HOJA_COMANDAS = "Comandas";
const HOJA_CLIENTES = "Clientes";
const HOJA_INSUMOS = "Insumos";
// Cuando un insumo llega a esta cantidad (o menos) se avisa al gerente por correo
const UMBRAL_AVISO_INSUMOS = 20;

// Insumos que se descuentan automáticamente con cada venta (la página manda "clave: cantidad")
const INSUMOS_CATALOGO = [
  { clave: "vasoPlastico14", nombre: "Vaso de plástico 14 oz" },
  { clave: "vasoPlastico16", nombre: "Vaso de plástico 16 oz" },
  { clave: "popote", nombre: "Popotes" },
  { clave: "tapaPlana", nombre: "Tapa plana" },
  { clave: "tapaDomo", nombre: "Tapa domo" },
  { clave: "vasoCafe12", nombre: "Vaso de café 12 oz" },
  { clave: "vasoCafe16", nombre: "Vaso de café 16 oz" },
  { clave: "tapaCafe", nombre: "Tapa de café" },
  { clave: "fajilla", nombre: "Fajilla de café" },
  { clave: "vasoVortice", nombre: "Vaso de cartón Vórtice" },
  { clave: "charolaCroissantCookie", nombre: "Charola croissant y cookie" },
  { clave: "vasoSundae", nombre: "Vaso para sundae" },
  { clave: "charolaTransparente", nombre: "Charolas transparentes" },
  { clave: "paqueteCucharas", nombre: "Paquetes de cucharas" },
  { clave: "paqueteServilletas", nombre: "Paquetes de servilletas" }
];
const ENCABEZADOS_INSUMOS = ["Clave", "Insumo", "Stock", "Avisado al gerente"];
const HOJA_RESUMEN = "Resumen del mes";
const HOJA_RESUMEN_ANTERIOR = "📊 Resumen"; // así se llamaba en los primeros archivos

// Tarjeta de lealtad (beta): puntos que gana el cliente por cada compra pagada
const PUNTOS_POR_COMPRA = 1;
// Las comandas no entregadas se borran solas después de estas horas
const HORAS_VIDA_COMANDA = 24;

const NOMBRES_MES = [
  "Enero", "Febrero", "Marzo", "Abril", "Mayo", "Junio",
  "Julio", "Agosto", "Septiembre", "Octubre", "Noviembre", "Diciembre"
];
const ABREV_MES = ["Ene", "Feb", "Mar", "Abr", "May", "Jun", "Jul", "Ago", "Sep", "Oct", "Nov", "Dic"];

const ENCABEZADOS_VENTAS = [
  "ID Venta",
  "Fecha y Hora",
  "Producto",
  "Base / Sabor",
  "Tamaño",
  "Fruta",
  "Topping / Extra",
  "Cantidad",
  "Precio Unitario",
  "Subtotal",
  "Método de Pago",
  "Cliente",
  "Puntos canjeados"
];

const ENCABEZADOS_COMANDAS = [
  "ID",
  "N° Orden",
  "Fecha y Hora",
  "Timestamp",
  "Estado",
  "Cliente",
  "Productos (JSON)"
];

const ENCABEZADOS_CLIENTES = [
  "Teléfono",
  "Nombre",
  "Puntos",
  "Compras",
  "Puntos canjeados",
  "Última visita"
];

const ENCABEZADOS_GASTOS = [
  "ID Gasto",
  "Fecha y Hora",
  "Concepto",
  "Monto",
  "Método"
];

// ======================================================================
// CLAVE DE ACCESO
// ======================================================================

function claveValida(clave) {
  const claveGuardada = PropertiesService.getScriptProperties().getProperty("CLAVE_ACCESO");
  if (!claveGuardada) return true; // sin clave configurada: acceso libre
  return String(clave || "") === claveGuardada;
}

// Contraseña de gerente: protege Caja (corte, gastos, resumen), ajustes de
// Inventario y de Insumos. Se guarda en la propiedad CLAVE_GERENTE del script.
// Sin esa propiedad, esas secciones quedan abiertas.
function gerenteValido(contrasena) {
  const guardada = PropertiesService.getScriptProperties().getProperty("CLAVE_GERENTE");
  if (!guardada) return true;
  return String(contrasena || "") === guardada;
}

function respuestaGerenteInvalido() {
  return responderJSON({
    status: "error",
    codigo: "GERENTE_INVALIDO",
    message: "Contraseña de gerente incorrecta."
  });
}

function respuestaClaveInvalida() {
  return responderJSON({
    status: "error",
    codigo: "CLAVE_INVALIDA",
    message: "Clave de acceso incorrecta."
  });
}

// ======================================================================
// FECHAS, SEMANAS Y ARCHIVO DEL MES
// ======================================================================

/** Partes de la fecha en la zona horaria de la tienda. diaSemana: 1 = lunes ... 7 = domingo */
function partesFecha(fecha) {
  return {
    anio: Number(Utilities.formatDate(fecha, ZONA_HORARIA, "yyyy")),
    mes: Number(Utilities.formatDate(fecha, ZONA_HORARIA, "M")),
    dia: Number(Utilities.formatDate(fecha, ZONA_HORARIA, "d")),
    diaSemana: Number(Utilities.formatDate(fecha, ZONA_HORARIA, "u"))
  };
}

/**
 * Nombre de la pestaña de la semana (lunes a domingo) dentro del mes.
 * Las semanas que cruzan de un mes a otro se recortan al mes, ej. "Semana 5 (29-31 Dic)".
 */
function nombreHojaSemana(fecha) {
  const p = partesFecha(fecha);
  const diasDelMes = new Date(p.anio, p.mes, 0).getDate();

  const inicio = Math.max(1, p.dia - (p.diaSemana - 1));
  const fin = Math.min(diasDelMes, p.dia + (7 - p.diaSemana));

  // Día de la semana del día 1 del mes (0 = lunes ... 6 = domingo)
  const diaSemanaDel1 = (((p.diaSemana - 1) - ((p.dia - 1) % 7)) + 7) % 7;
  const numSemana = Math.floor((p.dia - 1 + diaSemanaDel1) / 7) + 1;

  const dos = n => String(n).padStart(2, "0");
  return `Semana ${numSemana} (${dos(inicio)}-${dos(fin)} ${ABREV_MES[p.mes - 1]})`;
}

/**
 * Devuelve el archivo de Sheets del mes de `fecha`.
 * Si no existe y crearSiFalta es true, lo crea en la carpeta del archivo maestro.
 */
function obtenerArchivoDelMes(fecha, crearSiFalta) {
  const props = PropertiesService.getScriptProperties();
  const p = partesFecha(fecha);
  const propiedad = `ARCHIVO_${p.anio}-${String(p.mes).padStart(2, "0")}`;

  const idGuardado = props.getProperty(propiedad);
  if (idGuardado) {
    try {
      if (!DriveApp.getFileById(idGuardado).isTrashed()) {
        return SpreadsheetApp.openById(idGuardado);
      }
    } catch (e) {
      // El archivo se borró o ya no se puede abrir: se crea uno nuevo abajo
    }
  }

  if (!crearSiFalta) return null;

  const maestro = SpreadsheetApp.getActiveSpreadsheet();
  const nuevo = SpreadsheetApp.create(`${PREFIJO_ARCHIVO}${NOMBRES_MES[p.mes - 1]} ${p.anio}`);
  nuevo.setSpreadsheetTimeZone(ZONA_HORARIA);
  nuevo.setSpreadsheetLocale(maestro.getSpreadsheetLocale());

  // Mover el archivo nuevo a la misma carpeta que el maestro
  const carpetas = DriveApp.getFileById(maestro.getId()).getParents();
  if (carpetas.hasNext()) {
    DriveApp.getFileById(nuevo.getId()).moveTo(carpetas.next());
  }

  // La hoja inicial del archivo nuevo se convierte en la de Gastos del mes
  const hojaGastos = nuevo.getSheets()[0];
  hojaGastos.setName(HOJA_GASTOS);
  prepararHoja(hojaGastos, ENCABEZADOS_GASTOS);

  props.setProperty(propiedad, nuevo.getId());
  return nuevo;
}

/** Pone encabezados y diseño, y deja la columna de fecha como texto para que Sheets no la reinterprete */
function prepararHoja(hoja, encabezados) {
  hoja.getRange(1, 1, 1, encabezados.length).setValues([encabezados]).setFontWeight("bold");
  hoja.setFrozenRows(1);
  hoja.getRange("B:B").setNumberFormat("@");
  vestirHojaNueva(hoja);
}

function obtenerHojaSemana(archivo, fecha, crearSiFalta) {
  const nombre = nombreHojaSemana(fecha);
  let hoja = archivo.getSheetByName(nombre);
  if (!hoja && crearSiFalta) {
    hoja = archivo.insertSheet(nombre, archivo.getSheets().length);
    prepararHoja(hoja, ENCABEZADOS_VENTAS);
  } else if (hoja && crearSiFalta && hoja.getLastColumn() < ENCABEZADOS_VENTAS.length) {
    // Pestaña creada con la versión anterior: agregar las columnas nuevas
    hoja.getRange(1, 1, 1, ENCABEZADOS_VENTAS.length).setValues([ENCABEZADOS_VENTAS]).setFontWeight("bold");
  }
  return hoja;
}

function obtenerHojaGastos(archivo, crearSiFalta) {
  let hoja = archivo.getSheetByName(HOJA_GASTOS);
  if (!hoja && crearSiFalta) {
    hoja = archivo.insertSheet(HOJA_GASTOS, 0);
    prepararHoja(hoja, ENCABEZADOS_GASTOS);
  }
  return hoja;
}

// ======================================================================
// UTILIDADES DE LECTURA
// ======================================================================

/** Extrae solo los números del ID (ej. "V-30" -> 30, 1 -> 1) */
function limpiarNumeroId(valor) {
  if (typeof valor === "number") return valor;
  const match = String(valor).match(/\d+/);
  return match ? parseInt(match[0], 10) : NaN;
}

/** Obtiene el formato 'DD/MM/YYYY' de cualquier texto o Date */
function obtenerFechaCorta(valor) {
  if (!valor) return "";

  if (valor instanceof Date && !isNaN(valor.getTime())) {
    return Utilities.formatDate(valor, ZONA_HORARIA, "dd/MM/yyyy");
  }

  const str = String(valor).trim();

  // "26/09/2026..." o "26/9/2026..."
  const matchNum = str.match(/(\d{1,2})[\/\-](\d{1,2})[\/\-](\d{4})/);
  if (matchNum) {
    return `${matchNum[1].padStart(2, "0")}/${matchNum[2].padStart(2, "0")}/${matchNum[3]}`;
  }

  // "sábado, 26 de septiembre de 2026..."
  const meses = {
    "enero": "01", "febrero": "02", "marzo": "03", "abril": "04",
    "mayo": "05", "junio": "06", "julio": "07", "agosto": "08",
    "septiembre": "09", "octubre": "10", "noviembre": "11", "diciembre": "12"
  };
  const matchTexto = str.toLowerCase().match(/(\d{1,2})\s+de\s+([a-záéíóú]+)\s+de\s+(\d{4})/);
  if (matchTexto) {
    return `${matchTexto[1].padStart(2, "0")}/${meses[matchTexto[2]] || "01"}/${matchTexto[3]}`;
  }

  return "";
}

/** Texto "dd/MM/yyyy HH:mm:ss" de una celda, aunque Sheets la haya convertido en fecha */
function textoFechaHora(valor) {
  return valor instanceof Date
    ? Utilities.formatDate(valor, ZONA_HORARIA, "dd/MM/yyyy HH:mm:ss")
    : String(valor);
}

function aNumero(texto) {
  return parseFloat(String(texto).replace(/[^0-9.-]+/g, "")) || 0;
}

/** Agrega filas al final si la hoja (nace con 1000) ya no alcanza; heredan el formato de la última */
function asegurarFilas(hoja, ultimaNecesaria) {
  const filas = hoja.getMaxRows();
  if (ultimaNecesaria > filas) hoja.insertRowsAfter(filas, Math.max(ultimaNecesaria - filas, 200));
}

/**
 * Borra las filas indicadas. Google no deja quitar todas las que no están congeladas, así que
 * si ya no va a quedar ninguna se agrega antes una vacía. (Con cada comanda entregada la hoja
 * pierde una fila: después de unas mil órdenes, sin esto las ventas empezarían a marcar error.)
 */
function borrarFilas(hoja, filas) {
  if (!filas.length) return;
  const total = hoja.getMaxRows();
  if (total - hoja.getFrozenRows() <= filas.length) hoja.insertRowAfter(total);
  // De abajo hacia arriba, para que las de arriba no cambien de número
  filas.slice().sort((a, b) => b - a).forEach(f => hoja.deleteRow(f));
}

/** Busca el último ID válido de una hoja y devuelve el siguiente (se reinicia en 1 cada día) */
function siguienteIdDelDia(hoja, fechaHoyCorta) {
  const ultimaFila = hoja.getLastRow();
  if (ultimaFila > 1) {
    const valores = hoja.getRange(2, 1, ultimaFila - 1, 2).getDisplayValues();
    for (let i = valores.length - 1; i >= 0; i--) {
      const idNum = limpiarNumeroId(valores[i][0]);
      const fecha = obtenerFechaCorta(valores[i][1]);
      if (!isNaN(idNum) && fecha !== "") {
        return (fecha === fechaHoyCorta && idNum > 0) ? idNum + 1 : 1;
      }
    }
  }
  return 1;
}

/** Gastos registrados hoy en el archivo del mes */
function obtenerResumenGastosHoy(archivoMes, hoyCorta) {
  const resultado = { gastos: [], gastosEfectivo: 0, gastosTarjeta: 0, totalGastos: 0 };
  if (!archivoMes) return resultado;

  const hoja = obtenerHojaGastos(archivoMes, false);
  if (!hoja) return resultado;

  const ultimaFila = hoja.getLastRow();
  if (ultimaFila <= 1) return resultado;

  const valores = hoja.getRange(2, 1, ultimaFila - 1, 5).getValues();
  for (let i = 0; i < valores.length; i++) {
    if (obtenerFechaCorta(valores[i][1]) !== hoyCorta) continue;

    const monto = aNumero(valores[i][3]);
    const metodo = String(valores[i][4]).trim();
    const metodoLower = metodo.toLowerCase();

    if (metodoLower.includes("efectivo")) resultado.gastosEfectivo += monto;
    else if (metodoLower.includes("tarjeta")) resultado.gastosTarjeta += monto;
    resultado.totalGastos += monto;

    resultado.gastos.push({
      idGasto: String(valores[i][0]),
      fechaHora: textoFechaHora(valores[i][1]),
      concepto: String(valores[i][2]).trim(),
      monto: monto,
      metodo: metodo
    });
  }
  return resultado;
}

// ======================================================================
// GET: corte del día, gastos de hoy o inventario
// ======================================================================

function doGet(e) {
  const params = (e && e.parameter) ? e.parameter : {};
  if (!claveValida(params.clave)) return respuestaClaveInvalida();

  const ahora = new Date();
  const hoyCorta = Utilities.formatDate(ahora, ZONA_HORARIA, "dd/MM/yyyy");

  // CONTRASEÑA DE GERENTE: comprobar y proteger la información de caja
  if (params.accion === "verificarGerente") {
    if (!gerenteValido(params.gerente)) return respuestaGerenteInvalido();
    return responderJSON({
      status: "success",
      requerida: !!PropertiesService.getScriptProperties().getProperty("CLAVE_GERENTE")
    });
  }
  if ((params.accion === "corteHoy" || params.accion === "gastosHoy" || params.accion === "resumenMes")
      && !gerenteValido(params.gerente)) {
    return respuestaGerenteInvalido();
  }

  // COMANDAS EN PREPARACIÓN (compartidas entre dispositivos)
  if (params.accion === "comandas") {
    return responderJSON({ status: "success", comandas: listarComandas() });
  }

  // TARJETA DE LEALTAD: buscar cliente por teléfono
  if (params.accion === "cliente") {
    const tel = normalizarTelefono(params.telefono);
    if (!tel) return responderJSON({ status: "error", message: "Teléfono inválido (mínimo 8 dígitos)." });
    const c = buscarCliente(tel);
    return responderJSON({
      status: "success",
      telefono: tel,
      encontrado: !!c,
      nombre: c ? c.nombre : "",
      puntos: c ? c.puntos : 0,
      compras: c ? c.compras : 0,
      puntosPorCompra: PUNTOS_POR_COMPRA
    });
  }

  // RESUMEN DEL MES: regenera la pestaña "Resumen del mes" y devuelve los números
  if (params.accion === "resumenMes") {
    const archivo = obtenerArchivoDelMes(ahora, false);
    if (!archivo) return responderJSON({ status: "error", message: "Este mes todavía no tiene ventas." });
    const lock = LockService.getScriptLock();
    if (!lock.tryLock(30000)) {
      return responderJSON({ status: "error", message: "El servidor está ocupado, intenta de nuevo." });
    }
    try {
      return responderJSON(Object.assign({ status: "success" }, generarResumenMes(archivo)));
    } finally {
      lock.releaseLock();
    }
  }

  // Consultar no crea archivos: si aún no hay archivo del mes, todo está en 0
  const archivoMes = (params.accion === "gastosHoy" || params.accion === "corteHoy")
    ? obtenerArchivoDelMes(ahora, false)
    : null;

  // CASO 1: LISTA DE GASTOS DE HOY
  if (params.accion === "gastosHoy") {
    return responderJSON(obtenerResumenGastosHoy(archivoMes, hoyCorta));
  }

  // CASO 2: CORTE DE CAJA (VENTAS - GASTOS = NETO)
  if (params.accion === "corteHoy") {
    const resumen = {
      efectivo: 0, transferencia: 0, tarjeta: 0, totalGeneral: 0,
      gastosEfectivo: 0, gastosTarjeta: 0, totalGastos: 0,
      efectivoNeto: 0, tarjetaNeto: 0, totalNeto: 0
    };

    const hojaSemana = archivoMes ? obtenerHojaSemana(archivoMes, ahora, false) : null;
    if (hojaSemana && hojaSemana.getLastRow() > 1) {
      const valores = hojaSemana.getRange(2, 1, hojaSemana.getLastRow() - 1, 11).getValues();
      for (let i = 0; i < valores.length; i++) {
        if (obtenerFechaCorta(valores[i][1]) !== hoyCorta) continue;
        const subtotal = aNumero(valores[i][9]);
        const metodo = String(valores[i][10]).trim().toLowerCase();

        if (metodo.includes("efectivo")) resumen.efectivo += subtotal;
        else if (metodo.includes("transferencia")) resumen.transferencia += subtotal;
        else if (metodo.includes("tarjeta")) resumen.tarjeta += subtotal;
        resumen.totalGeneral += subtotal;
      }
    }

    const gastos = obtenerResumenGastosHoy(archivoMes, hoyCorta);
    resumen.gastosEfectivo = gastos.gastosEfectivo;
    resumen.gastosTarjeta = gastos.gastosTarjeta;
    resumen.totalGastos = gastos.totalGastos;

    resumen.efectivoNeto = resumen.efectivo - resumen.gastosEfectivo;
    resumen.tarjetaNeto = resumen.tarjeta - resumen.gastosTarjeta;
    resumen.totalNeto = resumen.totalGeneral - resumen.totalGastos;

    return responderJSON(resumen);
  }

  // CASO 3: INVENTARIO (vive en el archivo maestro)
  const maestro = SpreadsheetApp.getActiveSpreadsheet();
  let hojaInv = maestro.getSheetByName(HOJA_INVENTARIO);
  if (!hojaInv) hojaInv = inicializarHojaInventario(maestro);

  const datosInv = hojaInv.getDataRange().getValues();
  const inventario = { vortices: 0, cookies: 0, panMuerto: 0, bolsasHelado: 0 };
  for (let i = 0; i < datosInv.length; i++) {
    const clave = String(datosInv[i][0]).trim();
    if (inventario.hasOwnProperty(clave)) inventario[clave] = parseFloat(datosInv[i][1]) || 0;
  }
  inventario.croissants = inventario.panMuerto; // la fila "panMuerto" guarda los croissants

  // Insumos (vasos, tapas, etc.)
  const insumos = {};
  leerInsumos(obtenerHojaInsumos(maestro)).forEach(f => {
    if (f.clave && !(f.clave in insumos)) insumos[f.clave] = f.stock;
  });
  inventario.insumos = insumos;
  inventario.umbralInsumos = UMBRAL_AVISO_INSUMOS;
  inventario.correoGerenteConfigurado = !!PropertiesService.getScriptProperties().getProperty("CORREO_GERENTE");
  return responderJSON(inventario);
}

// ======================================================================
// POST: registrar venta, actualizar stock o registrar gasto
// ======================================================================

function doPost(e) {
  const lock = LockService.getScriptLock();
  if (!lock.tryLock(30000)) {
    return responderJSON({ status: "error", message: "El servidor está ocupado, intenta de nuevo." });
  }

  try {
    const rawData = JSON.parse(e.postData.contents);
    if (!claveValida(rawData.clave)) return respuestaClaveInvalida();

    if ((rawData.accion === "actualizarStock" || rawData.accion === "actualizarInsumo" || rawData.accion === "registrarGasto")
        && !gerenteValido(rawData.gerente)) {
      return respuestaGerenteInvalido();
    }

    const maestro = SpreadsheetApp.getActiveSpreadsheet();

    // ACCIÓN: ACTUALIZAR STOCK
    if (rawData.accion === "actualizarStock") {
      const stock = parseFloat(rawData.nuevoStock);
      if (isNaN(stock) || stock < 0) {
        return responderJSON({ status: "error", message: "Cantidad de stock inválida." });
      }
      actualizarStockDirecto(maestro, rawData.tipo, stock);
      return responderJSON({ status: "success" });
    }

    // ACCIÓN: AJUSTAR UN INSUMO (fijar la cantidad o sumar una entrada de mercancía)
    if (rawData.accion === "actualizarInsumo") {
      const valor = Number(rawData.valor);
      const modo = rawData.modo === "sumar" ? "sumar" : "fijar";
      if (!isFinite(valor) || valor < 0 || valor > 1000000) {
        return responderJSON({ status: "error", message: "Cantidad inválida." });
      }
      const r = actualizarInsumo(maestro, String(rawData.insumo || ""), Math.round(valor), modo);
      if (r.error) return responderJSON({ status: "error", message: r.error });
      return responderJSON({ status: "success", stock: r.stock });
    }

    // ACCIÓN: CAMBIAR ESTADO DE UNA COMANDA (listo / entregado)
    if (rawData.accion === "estadoComanda") {
      const estado = String(rawData.estado || "");
      if (estado !== "listo" && estado !== "entregado" && estado !== "preparando") {
        return responderJSON({ status: "error", message: "Estado de comanda inválido." });
      }
      cambiarEstadoComanda(String(rawData.id || ""), estado);
      return responderJSON({ status: "success", comandas: listarComandas() });
    }

    const ahora = new Date();
    const fechaHoyCorta = Utilities.formatDate(ahora, ZONA_HORARIA, "dd/MM/yyyy");
    const fechaHoraCompleta = Utilities.formatDate(ahora, ZONA_HORARIA, "dd/MM/yyyy HH:mm:ss");

    // ACCIÓN: REGISTRAR GASTO (pestaña Gastos del archivo del mes)
    if (rawData.accion === "registrarGasto") {
      const concepto = String(rawData.concepto || "").trim();
      const monto = parseFloat(rawData.monto);
      const metodo = String(rawData.metodo || "Efectivo").trim();

      if (!concepto || isNaN(monto) || monto <= 0) {
        return responderJSON({ status: "error", message: "Concepto o monto inválido." });
      }

      const archivoMes = obtenerArchivoDelMes(ahora, true);
      const hojaGastos = obtenerHojaGastos(archivoMes, true);
      const nuevoIdGasto = siguienteIdDelDia(hojaGastos, fechaHoyCorta);

      hojaGastos.appendRow([nuevoIdGasto, fechaHoraCompleta, concepto, monto, metodo]);
      SpreadsheetApp.flush();
      return responderJSON({ status: "success", idGasto: nuevoIdGasto });
    }

    // ACCIÓN POR DEFECTO: REGISTRAR VENTA (pestaña de la semana en el archivo del mes)
    const items = rawData.items || [];
    if (items.length === 0) {
      return responderJSON({ status: "error", message: "La venta no tiene productos." });
    }

    // Cliente (opcional) y puntos a canjear: se valida ANTES de guardar la venta
    const datosCliente = rawData.cliente || {};
    const telefono = normalizarTelefono(datosCliente.telefono);
    const nombreCliente = String(datosCliente.nombre || "").trim().slice(0, 40);
    const puntosCanje = items.reduce((acc, it) => acc + Math.max(0, parseInt(it.puntosCanje, 10) || 0), 0);
    let cliente = null;

    if (telefono) cliente = buscarCliente(telefono);
    if (puntosCanje > 0) {
      if (!telefono) {
        return responderJSON({ status: "error", message: "Para canjear puntos se necesita el teléfono del cliente." });
      }
      const disponibles = cliente ? cliente.puntos : 0;
      if (puntosCanje > disponibles) {
        return responderJSON({
          status: "error",
          message: `El cliente tiene ${disponibles} puntos y el canje necesita ${puntosCanje}.`
        });
      }
    }

    const nombreFinal = nombreCliente || (cliente ? cliente.nombre : "");
    const etiquetaCliente = telefono
      ? (nombreFinal ? `${nombreFinal} (${telefono})` : telefono)
      : nombreFinal;

    const archivoMes = obtenerArchivoDelMes(ahora, true);
    const hojaSemana = obtenerHojaSemana(archivoMes, ahora, true);
    const nuevoIdVenta = siguienteIdDelDia(hojaSemana, fechaHoyCorta);

    const filas = items.map(it => [
      nuevoIdVenta,
      fechaHoraCompleta,
      it.producto || "",
      it.variante || "",
      it.tamano || "N/A",
      it.fruta || "N/A",
      it.toppingExtra || "N/A",
      Number(it.cantidad) || 1,
      Number(it.precioUnitario) || 0,
      Number(it.subtotal) || 0,
      rawData.metodoPago || "Efectivo",
      etiquetaCliente,
      Math.max(0, parseInt(it.puntosCanje, 10) || 0)
    ]);

    const primeraFila = hojaSemana.getLastRow() + 1;
    asegurarFilas(hojaSemana, primeraFila + filas.length - 1);
    hojaSemana.getRange(primeraFila, 1, filas.length, ENCABEZADOS_VENTAS.length).setValues(filas);

    if (rawData.descuentoInventario) {
      descontarStock(maestro, rawData.descuentoInventario);
    }

    // Google junta las escrituras y puede avisar tarde de una falla. flush() las manda ya: si la
    // venta no se pudo guardar, el error sale aquí y no escondido en los avisos de más abajo.
    SpreadsheetApp.flush();

    // Insumos (vasos, tapas, popotes...). Si algo falla aquí la venta ya quedó guardada,
    // así que el error solo se reporta y nunca se pierde la venta.
    let infoInsumos = { nuevosBajos: [], avisoGerente: { enviado: false, motivo: "" }, error: "" };
    try {
      const consumo = rawData.descuentoInventario ? rawData.descuentoInventario.insumos : null;
      infoInsumos = Object.assign(infoInsumos, descontarInsumos(maestro, consumo));
      SpreadsheetApp.flush();
    } catch (errInsumos) {
      infoInsumos.error = String(errInsumos);
    }

    // Tarjeta de lealtad: descontar canje y sumar puntos de la compra
    let puntosCliente = null;
    if (telefono) {
      const totalPagado = filas.reduce((acc, f) => acc + f[9], 0);
      const ganados = totalPagado > 0 ? PUNTOS_POR_COMPRA : 0;
      puntosCliente = guardarCompraCliente(telefono, nombreFinal, cliente, ganados, puntosCanje, fechaHoraCompleta);
    }

    // Comanda compartida para la pantalla de preparación. La venta ya quedó guardada: si esto
    // falla se avisa en la página, pero no se responde error (la cobrarían dos veces).
    SpreadsheetApp.flush();
    let comandaError = "";
    try {
      agregarComanda(nuevoIdVenta, fechaHoraCompleta, nombreFinal, items);
      SpreadsheetApp.flush();
    } catch (errComanda) {
      comandaError = String(errComanda);
    }

    return responderJSON({
      status: "success",
      numOrden: nuevoIdVenta,
      puntosCliente: puntosCliente,
      insumosNuevosBajos: infoInsumos.nuevosBajos,
      avisoGerente: infoInsumos.avisoGerente,
      insumosError: infoInsumos.error,
      comandaError: comandaError
    });

  } catch (err) {
    return responderJSON({ status: "error", message: err.toString() });
  } finally {
    lock.releaseLock();
  }
}

// ======================================================================
// INVENTARIO (archivo maestro)
// ======================================================================

function descontarStock(ss, desc) {
  const hojaInv = ss.getSheetByName(HOJA_INVENTARIO);
  if (!hojaInv) return;
  const datos = hojaInv.getDataRange().getValues();
  for (let i = 0; i < datos.length; i++) {
    const k = String(datos[i][0]).trim();
    const actual = parseFloat(datos[i][1]) || 0;
    if ((k === "vortices" || k === "vortice") && desc.reqVortices) {
      hojaInv.getRange(i + 1, 2).setValue(Math.max(0, actual - desc.reqVortices));
    } else if ((k === "cookies" || k === "cookie") && desc.reqGalletas) {
      hojaInv.getRange(i + 1, 2).setValue(Math.max(0, actual - desc.reqGalletas));
    } else if (k === "panMuerto" && (desc.reqCroissants || desc.reqPanMuerto)) {
      hojaInv.getRange(i + 1, 2).setValue(Math.max(0, actual - (desc.reqCroissants || desc.reqPanMuerto)));
    }
  }
}

function actualizarStockDirecto(ss, tipo, stock) {
  let hojaInv = ss.getSheetByName(HOJA_INVENTARIO);
  if (!hojaInv) hojaInv = inicializarHojaInventario(ss);
  // La página manda "croissant": se guarda en la fila "panMuerto", que es la que se lee
  const mapa = {
    vortice: "vortices",
    cookie: "cookies",
    croissant: "panMuerto",
    panMuerto: "panMuerto",
    bolsasHelado: "bolsasHelado"
  };
  const destino = mapa[tipo] || tipo;
  const datos = hojaInv.getDataRange().getValues();
  for (let i = 0; i < datos.length; i++) {
    if (String(datos[i][0]).trim() === destino) {
      hojaInv.getRange(i + 1, 2).setValue(stock);
      return;
    }
  }
  hojaInv.appendRow([destino, stock]);
}

function inicializarHojaInventario(ss) {
  const hoja = ss.insertSheet(HOJA_INVENTARIO);
  hoja.appendRow(["Item", "Stock"]);
  hoja.appendRow(["vortices", 0]);
  hoja.appendRow(["cookies", 0]);
  hoja.appendRow(["panMuerto", 0]);
  hoja.appendRow(["bolsasHelado", 0]);
  vestirHojaNueva(hoja);
  return hoja;
}

// ======================================================================
// INSUMOS (hoja "Insumos" del archivo maestro)
// ======================================================================

/** Devuelve la hoja Insumos; la crea y agrega los insumos que falten (con stock 0) */
function obtenerHojaInsumos(ss) {
  let hoja = ss.getSheetByName(HOJA_INSUMOS);
  let nueva = false;
  if (!hoja) {
    try {
      hoja = ss.insertSheet(HOJA_INSUMOS);
      hoja.getRange(1, 1, 1, ENCABEZADOS_INSUMOS.length).setValues([ENCABEZADOS_INSUMOS]).setFontWeight("bold");
      hoja.setFrozenRows(1);
      nueva = true;
    } catch (e) {
      hoja = ss.getSheetByName(HOJA_INSUMOS); // otro dispositivo la creó al mismo tiempo
      if (!hoja) throw e;
    }
  }
  const existentes = leerInsumos(hoja).map(f => f.clave);
  INSUMOS_CATALOGO.forEach(ins => {
    if (existentes.indexOf(ins.clave) === -1) hoja.appendRow([ins.clave, ins.nombre, 0, "no"]);
  });
  if (nueva) vestirHojaNueva(hoja);
  return hoja;
}

function leerInsumos(hoja) {
  if (hoja.getLastRow() <= 1) return [];
  return hoja.getRange(2, 1, hoja.getLastRow() - 1, ENCABEZADOS_INSUMOS.length).getValues()
    .map((f, i) => {
      const avisado = String(f[3]).trim().toLowerCase();
      return {
        fila: i + 2,
        clave: String(f[0]).trim(),
        nombre: String(f[1]),
        stock: Number(f[2]) || 0,
        avisado: avisado === "sí" || avisado === "si"
      };
    });
  // Ojo: se conservan también las filas vacías para que `fila` siempre sea la fila real de la hoja
}

/**
 * Descuenta los insumos de una venta. `consumo` es { clave: cantidad }.
 * Lee la hoja una vez y la escribe una vez (se ejecuta con el candado tomado).
 * Devuelve los insumos que acaban de llegar al mínimo y el resultado del aviso al gerente.
 */
function descontarInsumos(ss, consumo) {
  const resultado = { nuevosBajos: [], avisoGerente: { enviado: false, motivo: "" } };
  if (!consumo || typeof consumo !== "object") return resultado;

  const hoja = obtenerHojaInsumos(ss);
  const filas = leerInsumos(hoja);
  if (filas.length === 0) return resultado;

  let huboCambios = false;
  const vistos = {};
  filas.forEach(f => {
    if (!f.clave || vistos[f.clave]) return; // filas vacías y claves repetidas se ignoran
    vistos[f.clave] = true;
    const n = Math.floor(Number(consumo[f.clave]));
    if (!isFinite(n) || n <= 0) return;
    huboCambios = true;
    f.modificada = true;
    f.stock = Math.max(0, f.stock - Math.min(n, 1000));
    if (f.stock <= UMBRAL_AVISO_INSUMOS && !f.avisado) {
      f.avisado = true;
      f.recienBajo = true;
      resultado.nuevosBajos.push({ clave: f.clave, nombre: f.nombre, stock: f.stock });
    }
  });
  if (!huboCambios) return resultado;

  // Se escribe SOLO cada fila cambiada en su propia fila (nunca un bloque seguido)
  filas.filter(f => f.modificada).forEach(f => {
    hoja.getRange(f.fila, 3, 1, 2).setValues([[f.stock, f.avisado ? "sí" : "no"]]);
  });

  if (resultado.nuevosBajos.length > 0) {
    resultado.avisoGerente = enviarAvisoInsumos(resultado.nuevosBajos, ss.getUrl());
    // Si el correo falló, se vuelve a intentar con la siguiente venta
    if (!resultado.avisoGerente.enviado && resultado.avisoGerente.reintentar) {
      filas.filter(f => f.recienBajo).forEach(f => hoja.getRange(f.fila, 4).setValue("no"));
    }
  }
  return resultado;
}

/** Fija o suma la cantidad de un insumo. Re-arma el aviso al gerente. */
function actualizarInsumo(ss, clave, valor, modo) {
  if (!clave) return { error: "Insumo desconocido." };
  const hoja = obtenerHojaInsumos(ss);
  const f = leerInsumos(hoja).filter(x => x.clave === clave)[0];
  if (!f) return { error: "Insumo desconocido." };
  const nuevo = modo === "sumar" ? f.stock + valor : valor;
  hoja.getRange(f.fila, 3, 1, 2).setValues([[nuevo, "no"]]);
  return { stock: nuevo };
}

/** Manda el correo al gerente. Nunca lanza error: la venta no debe fallar por esto. */
function enviarAvisoInsumos(lista, urlHoja) {
  const correo = PropertiesService.getScriptProperties().getProperty("CORREO_GERENTE");
  if (!correo) {
    return {
      enviado: false,
      reintentar: false,
      motivo: "Falta configurar CORREO_GERENTE en las propiedades del Apps Script."
    };
  }
  try {
    const lineas = lista.map(i => `• ${i.nombre}: quedan ${i.stock}`).join("\n");
    MailApp.sendEmail(
      correo,
      `⚠️ Vórtice: insumos por acabarse (${lista.length})`,
      `Estos insumos llegaron a ${UMBRAL_AVISO_INSUMOS} o menos:\n\n${lineas}\n\n` +
      `Hay que surtirlos pronto.\n` + (urlHoja ? `Inventario: ${urlHoja}\n` : "") +
      `\n(Mensaje automático del punto de venta. Solo se avisa una vez por insumo hasta que se vuelva a surtir.)`
    );
    return { enviado: true, reintentar: false, motivo: "" };
  } catch (e) {
    return { enviado: false, reintentar: true, motivo: "No se pudo enviar el correo: " + e };
  }
}

/** Ejecútala desde el editor (después de poner CORREO_GERENTE) para autorizar y probar el correo */
function probarAvisoGerente() {
  const r = enviarAvisoInsumos(
    [{ nombre: "Prueba: este es solo un correo de prueba", stock: UMBRAL_AVISO_INSUMOS }],
    SpreadsheetApp.getActiveSpreadsheet().getUrl()
  );
  Logger.log(r.enviado ? "Correo de prueba enviado al gerente." : "No se envió: " + r.motivo);
}

// ======================================================================
// HOJAS DEL ARCHIVO MAESTRO (Comandas, Clientes)
// ======================================================================

function obtenerHojaMaestro(nombre, encabezados) {
  const ss = SpreadsheetApp.getActiveSpreadsheet();
  let hoja = ss.getSheetByName(nombre);
  if (!hoja) {
    hoja = ss.insertSheet(nombre);
    hoja.getRange(1, 1, 1, encabezados.length).setValues([encabezados]).setFontWeight("bold");
    hoja.setFrozenRows(1);
    hoja.getRange("A:A").setNumberFormat("@"); // IDs y teléfonos como texto
    vestirHojaNueva(hoja);
  }
  return hoja;
}

// ----- Comandas -----

function listarComandas() {
  const hoja = SpreadsheetApp.getActiveSpreadsheet().getSheetByName(HOJA_COMANDAS);
  if (!hoja || hoja.getLastRow() <= 1) return [];
  const limite = Date.now() - HORAS_VIDA_COMANDA * 3600000;

  return hoja.getRange(2, 1, hoja.getLastRow() - 1, ENCABEZADOS_COMANDAS.length).getValues()
    .filter(f => f[0] !== "" && f[4] !== "entregado" && Number(f[3]) >= limite)
    .map(f => {
      let items = [];
      try { items = JSON.parse(f[6]); } catch (e) { /* comanda dañada: sin productos */ }
      return {
        id: String(f[0]),
        numOrden: f[1],
        timestamp: Number(f[3]),
        estado: String(f[4]),
        cliente: String(f[5] || ""),
        items: items
      };
    })
    .sort((a, b) => b.timestamp - a.timestamp);
}

function agregarComanda(numOrden, fechaHora, cliente, items) {
  const hoja = obtenerHojaMaestro(HOJA_COMANDAS, ENCABEZADOS_COMANDAS);
  limpiarComandasViejas(hoja);
  const productos = items.map(it => ({
    producto: it.producto || "",
    variante: it.variante || "",
    tamano: it.tamano || "N/A",
    fruta: it.fruta || "N/A",
    toppingExtra: it.toppingExtra || "N/A",
    cantidad: Number(it.cantidad) || 1
  }));
  hoja.appendRow([
    Utilities.getUuid().slice(0, 8),
    numOrden,
    fechaHora,
    Date.now(),
    "preparando",
    cliente || "",
    JSON.stringify(productos)
  ]);
}

/** Borra las comandas entregadas y las que tienen más de HORAS_VIDA_COMANDA */
function limpiarComandasViejas(hoja) {
  if (hoja.getLastRow() <= 1) return;
  const limite = Date.now() - HORAS_VIDA_COMANDA * 3600000;
  const datos = hoja.getRange(2, 1, hoja.getLastRow() - 1, 5).getValues();
  const viejas = [];
  datos.forEach((f, i) => {
    if (f[4] === "entregado" || Number(f[3]) < limite) viejas.push(i + 2);
  });
  borrarFilas(hoja, viejas);
}

function cambiarEstadoComanda(id, estado) {
  const hoja = SpreadsheetApp.getActiveSpreadsheet().getSheetByName(HOJA_COMANDAS);
  if (!hoja || hoja.getLastRow() <= 1 || !id) return false;
  const ids = hoja.getRange(2, 1, hoja.getLastRow() - 1, 1).getDisplayValues();
  for (let i = 0; i < ids.length; i++) {
    if (ids[i][0] === id) {
      if (estado === "entregado") borrarFilas(hoja, [i + 2]);
      else hoja.getRange(i + 2, 5).setValue(estado);
      return true;
    }
  }
  return false; // ya la había entregado otro dispositivo
}

// ----- Clientes (tarjeta de lealtad beta) -----

/** Deja solo dígitos y usa los últimos 10. Menos de 8 dígitos no es un teléfono válido. */
function normalizarTelefono(tel) {
  const digitos = String(tel || "").replace(/\D/g, "");
  return digitos.length >= 8 ? digitos.slice(-10) : "";
}

function buscarCliente(telefono) {
  const hoja = SpreadsheetApp.getActiveSpreadsheet().getSheetByName(HOJA_CLIENTES);
  if (!hoja || hoja.getLastRow() <= 1) return null;
  const datos = hoja.getRange(2, 1, hoja.getLastRow() - 1, ENCABEZADOS_CLIENTES.length).getValues();
  for (let i = 0; i < datos.length; i++) {
    if (normalizarTelefono(datos[i][0]) === telefono) {
      return {
        fila: i + 2,
        nombre: String(datos[i][1] || ""),
        puntos: Number(datos[i][2]) || 0,
        compras: Number(datos[i][3]) || 0,
        canjeados: Number(datos[i][4]) || 0
      };
    }
  }
  return null;
}

/** Guarda la compra del cliente y devuelve sus puntos nuevos */
function guardarCompraCliente(telefono, nombre, cliente, ganados, canjeados, fechaHora) {
  const hoja = obtenerHojaMaestro(HOJA_CLIENTES, ENCABEZADOS_CLIENTES);
  if (!cliente) {
    const puntos = Math.max(0, ganados - canjeados);
    hoja.appendRow([telefono, nombre, puntos, 1, canjeados, fechaHora]);
    return puntos;
  }
  const puntos = Math.max(0, cliente.puntos - canjeados + ganados);
  hoja.getRange(cliente.fila, 2, 1, 5).setValues([[
    nombre || cliente.nombre,
    puntos,
    cliente.compras + 1,
    cliente.canjeados + canjeados,
    fechaHora
  ]]);
  return puntos;
}

// ======================================================================
// ASPECTO DE LAS HOJAS
// Esta sección solo cambia cómo se ven las hojas, nunca lo que guardan.
// ======================================================================

const COLOR = {
  ciruela: "#992D54",
  ciruelaOscuro: "#741D3D",
  rosa: "#E1C0C9",
  rosaClaro: "#F8F0F3",
  tinta: "#1B1718",
  gris: "#6E6266",
  grisClaro: "#A09398",
  verde: "#1D4A2C",
  verdeClaro: "#E3EFE6",
  ambar: "#7A4F00",
  ambarClaro: "#FDF1D8",
  rojo: "#A61C22",
  rojoClaro: "#FBE4E5",
  blanco: "#FFFFFF"
};
const FUENTE_TITULOS = "Montserrat";
const FUENTE_TEXTO = "Roboto";

const TEXTO = "@"; // tal cual: Sheets no lo convierte en fecha ni en número
const ENTERO = "0";
const PESOS = "$#,##0.00";

// Franjas en renglones alternados, solo donde hay datos
const FRANJA_POR_RENGLON = '=((-1)^ROW()=-1)*($A2<>"")=1';

/**
 * Cómo se ve cada pestaña. Por columna: [ancho en pixeles, alineación, formato].
 *
 * Ojo con los formatos: "Fecha y Hora" va SIEMPRE como texto (si Sheets la vuelve fecha, el
 * corte y el resumen podrían dejar de contar esas ventas) y los ID no llevan comas ni decimales.
 *
 * En las reglas de color, (-1)^n vale -1 solo cuando n es impar. Se escriben sin separar datos
 * con coma o punto y coma, porque eso cambia según el país configurado en la hoja. Sheets
 * aplica la primera regla que se cumple, por eso la más específica va arriba.
 */
const ASPECTO_HOJAS = {
  // Todas las pestañas "Semana N (...)". Las franjas van por orden, no por renglón:
  // los productos de una misma venta quedan juntos en la misma franja.
  Semana: {
    pestana: COLOR.rosa,
    encabezados: ENCABEZADOS_VENTAS,
    columnas: [
      [80, "center", ENTERO],        // ID Venta
      [150, "left", TEXTO],          // Fecha y Hora
      [180, "left", TEXTO],          // Producto
      [180, "left", TEXTO],          // Base / Sabor
      [95, "left", TEXTO],           // Tamaño
      [140, "left", TEXTO],          // Fruta
      [330, "left", TEXTO],          // Topping / Extra
      [90, "center", ENTERO],        // Cantidad
      [105, "right", PESOS],         // Precio Unitario
      [105, "right", PESOS],         // Subtotal
      [140, "center", TEXTO],        // Método de Pago
      [190, "left", TEXTO],          // Cliente
      [100, "center", '0;-0;"–"']    // Puntos canjeados (el cero se ve como una raya)
    ],
    negritas: [10],
    reglas: [
      { donde: "E2:G", si: '=((-1)^$A2=-1)*(E2="N/A")=1', fondo: COLOR.rosaClaro, letra: COLOR.grisClaro },
      { donde: "E2:G", si: '=E2="N/A"', letra: COLOR.grisClaro },
      { donde: "A2:M", si: "=(-1)^$A2=-1", fondo: COLOR.rosaClaro }
    ]
  },

  [HOJA_GASTOS]: {
    pestana: COLOR.rojo,
    encabezados: ENCABEZADOS_GASTOS,
    columnas: [
      [80, "center", ENTERO],        // ID Gasto
      [150, "left", TEXTO],          // Fecha y Hora
      [340, "left", TEXTO],          // Concepto
      [120, "right", PESOS],         // Monto
      [130, "center", TEXTO]         // Método
    ],
    negritas: [4],
    reglas: [{ donde: "A2:E", si: FRANJA_POR_RENGLON, fondo: COLOR.rosaClaro }]
  },

  [HOJA_INVENTARIO]: {
    pestana: COLOR.verde,
    encabezados: ["Producto", "Stock"],
    columnas: [
      [260, "left", null],           // clave del sistema; se muestra el nombre (ver `nombres`)
      [150, "right", '0;-0;"Agotado   "0']
    ],
    negritas: [2],
    lineas: true,
    // La celda sigue guardando la clave que usa el sistema; solo cambia lo que se lee en pantalla
    nombres: { vortices: "Vórtices", cookies: "Galletas", panMuerto: "Croissants", bolsasHelado: "Bolsas de helado" },
    reglas: [{ donde: "B2:B", si: '=($B2=0)*($A2<>"")=1', fondo: COLOR.rojoClaro, letra: COLOR.rojo }]
  },

  [HOJA_INSUMOS]: {
    pestana: COLOR.verde,
    encabezados: ENCABEZADOS_INSUMOS,
    columnas: [
      [170, "left", TEXTO],          // Clave (oculta)
      [260, "left", TEXTO],          // Insumo
      [150, "right", `[<=${UMBRAL_AVISO_INSUMOS}]"Por surtir   "0;[>${UMBRAL_AVISO_INSUMOS}]0;0`], // Stock
      [130, "center", TEXTO]         // Avisado al gerente: "sí" / "no"
    ],
    negritas: [3],
    ocultas: [1],
    lineas: true,
    reglas: [{ donde: "C2:C", si: `=($C2<=${UMBRAL_AVISO_INSUMOS})*($B2<>"")=1`, fondo: COLOR.rojoClaro, letra: COLOR.rojo }]
  },

  [HOJA_COMANDAS]: {
    pestana: COLOR.ciruela,
    encabezados: ENCABEZADOS_COMANDAS,
    columnas: [
      [90, "left", TEXTO],           // ID (oculta)
      [90, "center", ENTERO],        // N° Orden
      [150, "left", TEXTO],          // Fecha y Hora
      [130, "right", ENTERO],        // Timestamp (oculta)
      [120, "center", TEXTO],        // Estado
      [220, "left", TEXTO],          // Cliente
      [300, "left", TEXTO]           // Productos en JSON (oculta)
    ],
    ocultas: [1, 4, 7],
    reglas: [
      { donde: "E2:E", si: '=E2="listo"', fondo: COLOR.verdeClaro, letra: COLOR.verde },
      { donde: "E2:E", si: '=E2="preparando"', fondo: COLOR.ambarClaro, letra: COLOR.ambar },
      { donde: "A2:G", si: FRANJA_POR_RENGLON, fondo: COLOR.rosaClaro }
    ]
  },

  [HOJA_CLIENTES]: {
    pestana: COLOR.ciruela,
    encabezados: ENCABEZADOS_CLIENTES,
    columnas: [
      [130, "left", TEXTO],          // Teléfono
      [220, "left", TEXTO],          // Nombre
      [90, "right", ENTERO],         // Puntos
      [90, "right", ENTERO],         // Compras
      [110, "right", ENTERO],        // Puntos canjeados
      [160, "center", TEXTO]         // Última visita
    ],
    negritas: [3],
    reglas: [{ donde: "A2:F", si: FRANJA_POR_RENGLON, fondo: COLOR.rosaClaro }]
  }
};

/**
 * Le da el diseño de Vórtice a una pestaña del sistema. Las que no conoce no las toca.
 * Devuelve true si le dio formato.
 */
function vestirHoja(hoja) {
  const nombre = hoja.getName();
  const aspecto = ASPECTO_HOJAS[nombre.indexOf("Semana ") === 0 ? "Semana" : nombre];
  if (!aspecto) return false;
  // Un inventario sin renglón de encabezados se deja como está: ponérselos taparía un producto
  if (aspecto.nombres && aspecto.nombres[String(hoja.getRange(1, 1).getValue()).trim()]) return false;

  const columnas = aspecto.columnas;
  const filas = hoja.getMaxRows();

  hoja.setHiddenGridlines(true);
  hoja.setTabColor(aspecto.pestana);
  hoja.setFrozenRows(1);
  hoja.getRange(1, 1, filas, columnas.length)
    .setFontFamily(FUENTE_TEXTO).setFontSize(10).setFontColor(COLOR.tinta)
    .setVerticalAlignment("middle").setWrapStrategy(SpreadsheetApp.WrapStrategy.WRAP);

  columnas.forEach((c, i) => {
    const columna = hoja.getRange(1, i + 1, filas, 1);
    hoja.setColumnWidth(i + 1, c[0]);
    columna.setHorizontalAlignment(c[1]);
    if (c[2]) columna.setNumberFormat(c[2]);
  });
  (aspecto.negritas || []).forEach(c => hoja.getRange(1, c, filas, 1).setFontWeight("bold"));
  (aspecto.ocultas || []).forEach(c => {
    hoja.getRange(1, c, filas, 1).setWrapStrategy(SpreadsheetApp.WrapStrategy.CLIP);
    hoja.hideColumns(c);
  });

  if (filas > 1) hoja.setRowHeights(2, filas - 1, 26);
  hoja.setRowHeight(1, 40);
  const encabezado = hoja.getRange(1, 1, 1, columnas.length);
  encabezado.setValues([aspecto.encabezados])
    .setBackground(COLOR.ciruela).setFontColor(COLOR.blanco)
    .setFontFamily(FUENTE_TITULOS).setFontWeight("bold");

  const conDatos = hoja.getLastRow() - 1;
  if (aspecto.lineas && conDatos > 0) {
    hoja.getRange(2, 1, conDatos, columnas.length)
      .setBorder(null, null, true, null, null, true, COLOR.rosa, SpreadsheetApp.BorderStyle.SOLID);
  }
  if (aspecto.nombres && conDatos > 0) {
    hoja.getRange(2, 1, conDatos, 1).getValues().forEach((f, i) => {
      const visible = aspecto.nombres[String(f[0]).trim()];
      if (visible) hoja.getRange(i + 2, 1).setNumberFormat(`0;-0;0;"${visible}"`);
    });
  }

  hoja.setConditionalFormatRules(aspecto.reglas.map(r => {
    const regla = SpreadsheetApp.newConditionalFormatRule()
      .whenFormulaSatisfied(r.si).setRanges([hoja.getRange(r.donde)]);
    if (r.fondo) regla.setBackground(r.fondo);
    if (r.letra) regla.setFontColor(r.letra);
    return regla.build();
  }));
  return true;
}

/**
 * Para las pestañas que se crean a media venta: el diseño es un adorno, así que si falla
 * solo se anota en el registro. Lo escrito antes se guarda primero (flush) para que un
 * error del formato no se lo lleve.
 */
function vestirHojaNueva(hoja) {
  SpreadsheetApp.flush();
  try {
    vestirHoja(hoja);
    SpreadsheetApp.flush();
  } catch (e) {
    Logger.log(`No se pudo dar formato a "${hoja.getName()}": ${e}`);
  }
}

/**
 * Ejecútala UNA vez desde el editor para darles el diseño nuevo a las hojas que ya existían:
 * este archivo y el de cada mes. No borra ni cambia ningún dato y se puede repetir.
 */
function darFormatoProfesional() {
  const fallas = [];
  const vestir = (archivo, hoja) => {
    try {
      vestirHoja(hoja);
      SpreadsheetApp.flush();
    } catch (e) {
      fallas.push(`${archivo.getName()} → ${hoja.getName()}: ${e}`);
    }
  };

  const maestro = SpreadsheetApp.getActiveSpreadsheet();
  maestro.getSheets().forEach(h => vestir(maestro, h));
  Logger.log(`Listo: ${maestro.getName()}`);

  const props = PropertiesService.getScriptProperties();
  props.getKeys().filter(k => /^ARCHIVO_\d{4}-\d{2}$/.test(k)).sort().forEach(k => {
    try {
      const id = props.getProperty(k);
      if (DriveApp.getFileById(id).isTrashed()) return;
      const archivo = SpreadsheetApp.openById(id);
      archivo.getSheets().forEach(h => vestir(archivo, h));
      generarResumenMes(archivo);
      SpreadsheetApp.flush();
      Logger.log(`Listo: ${archivo.getName()} → ${archivo.getUrl()}`);
    } catch (e) {
      fallas.push(`${k}: ${e}`);
    }
  });

  if (fallas.length) Logger.log(`Esto no se pudo:\n${fallas.join("\n")}`);
  else Logger.log("Todas las hojas quedaron con el diseño nuevo.");
}

// ======================================================================
// RESUMEN DEL MES (pestaña "Resumen del mes" en el archivo del mes)
// ======================================================================

const DIAS_SEMANA = ["Domingo", "Lunes", "Martes", "Miércoles", "Jueves", "Viernes", "Sábado"];

function generarResumenMes(archivo) {
  const porMetodo = { Efectivo: 0, Tarjeta: 0, Transferencia: 0 };
  const ordenes = {};            // "dd/MM/yyyy#id" -> true
  const productos = {};          // "Producto (variante)" -> { cantidad, monto }
  const porDia = DIAS_SEMANA.map(() => ({ monto: 0, ordenes: {} }));
  const porHora = {};            // "HH" -> { monto, ordenes }
  const porFecha = {};           // día del mes (1 a 31) -> { monto, ordenes }
  let totalVentas = 0;
  let canjes = 0;
  let puntosCanjeados = 0;

  archivo.getSheets()
    .filter(h => h.getName().indexOf("Semana ") === 0 && h.getLastRow() > 1)
    .forEach(hoja => {
      const ancho = Math.min(hoja.getLastColumn(), ENCABEZADOS_VENTAS.length);
      const filas = hoja.getRange(2, 1, hoja.getLastRow() - 1, ancho).getValues();
      filas.forEach(f => {
        const m = textoFechaHora(f[1]).match(/(\d{2})\/(\d{2})\/(\d{4})\s+(\d{2})/);
        if (!m) return;
        const subtotal = aNumero(f[9]);
        const cantidad = Number(f[7]) || 0;
        const metodo = String(f[10]).trim();
        const claveOrden = `${m[1]}/${m[2]}/${m[3]}#${f[0]}`;

        totalVentas += subtotal;
        if (porMetodo.hasOwnProperty(metodo)) porMetodo[metodo] += subtotal;
        ordenes[claveOrden] = true;

        const nombre = f[3] ? `${f[2]} (${f[3]})` : String(f[2]);
        if (!productos[nombre]) productos[nombre] = { cantidad: 0, monto: 0 };
        productos[nombre].cantidad += cantidad;
        productos[nombre].monto += subtotal;

        const dia = new Date(Number(m[3]), Number(m[2]) - 1, Number(m[1])).getDay();
        porDia[dia].monto += subtotal;
        porDia[dia].ordenes[claveOrden] = true;

        const hora = m[4];
        if (!porHora[hora]) porHora[hora] = { monto: 0, ordenes: {} };
        porHora[hora].monto += subtotal;
        porHora[hora].ordenes[claveOrden] = true;

        const diaMes = Number(m[1]);
        if (!porFecha[diaMes]) porFecha[diaMes] = { monto: 0, ordenes: {} };
        porFecha[diaMes].monto += subtotal;
        porFecha[diaMes].ordenes[claveOrden] = true;

        const pts = Number(f[12]) || 0;
        if (pts > 0) { canjes++; puntosCanjeados += pts; }
      });
    });

  // Gastos del mes
  const gastosPorMetodo = { Efectivo: 0, Tarjeta: 0 };
  const conceptos = {};
  let totalGastos = 0;
  const hojaGastos = obtenerHojaGastos(archivo, false);
  if (hojaGastos && hojaGastos.getLastRow() > 1) {
    hojaGastos.getRange(2, 1, hojaGastos.getLastRow() - 1, 5).getValues().forEach(g => {
      const monto = aNumero(g[3]);
      if (!monto) return;
      totalGastos += monto;
      const metodo = String(g[4]).toLowerCase().includes("tarjeta") ? "Tarjeta" : "Efectivo";
      gastosPorMetodo[metodo] += monto;
      const concepto = String(g[2]).trim() || "Sin concepto";
      conceptos[concepto] = (conceptos[concepto] || 0) + monto;
    });
  }

  const numOrdenes = Object.keys(ordenes).length;
  const ticketPromedio = numOrdenes ? totalVentas / numOrdenes : 0;
  const topProductos = Object.keys(productos)
    .map(n => ({ nombre: n, cantidad: productos[n].cantidad, monto: productos[n].monto }))
    .sort((a, b) => b.cantidad - a.cantidad || b.monto - a.monto);
  const dias = porDia.map((d, i) => ({ dia: DIAS_SEMANA[i], monto: d.monto, ordenes: Object.keys(d.ordenes).length }));
  const ordenDias = [1, 2, 3, 4, 5, 6, 0].map(i => dias[i]); // lunes a domingo
  // Los días y las horas sin ventas que quedan en medio van en cero, para que las gráficas no los brinquen
  const seguidos = (grupo, desde, etiqueta) => {
    const claves = Object.keys(grupo).map(Number);
    const lista = [];
    if (!claves.length) return lista;
    for (let n = desde || Math.min.apply(null, claves); n <= Math.max.apply(null, claves); n++) {
      const g = grupo[n] || grupo[String(n).padStart(2, "0")] || { monto: 0, ordenes: {} };
      lista.push(Object.assign(etiqueta(n), { monto: g.monto, ordenes: Object.keys(g.ordenes).length }));
    }
    return lista;
  };
  const horas = seguidos(porHora, null, n => ({ hora: `${String(n).padStart(2, "0")}:00` }));
  const fechas = seguidos(porFecha, 1, n => ({ dia: String(n) }));
  const mejorDia = dias.slice().sort((a, b) => b.monto - a.monto)[0];
  const horaPico = horas.slice().sort((a, b) => b.ordenes - a.ordenes || b.monto - a.monto)[0];
  const topGastos = Object.keys(conceptos).map(c => ({ concepto: c, monto: conceptos[c] }))
    .sort((a, b) => b.monto - a.monto);

  const mes = archivo.getName().replace(PREFIJO_ARCHIVO, "");
  const actualizado = Utilities.formatDate(new Date(), ZONA_HORARIA, "dd/MM/yyyy HH:mm");
  const mejorDiaConVentas = mejorDia && mejorDia.monto > 0 ? mejorDia : null;

  dibujarResumen(obtenerHojaResumen(archivo), {
    mes, actualizado, totalVentas, totalGastos, numOrdenes, ticketPromedio, canjes, puntosCanjeados,
    mejorDia: mejorDiaConVentas, horaPico, porMetodo, gastosPorMetodo,
    topProductos, topGastos, fechas, ordenDias, horas
  });

  return {
    mes: mes,
    url: archivo.getUrl(),
    actualizado: actualizado,
    totalVentas: totalVentas,
    ordenes: numOrdenes,
    ticketPromedio: ticketPromedio,
    porMetodo: porMetodo,
    totalGastos: totalGastos,
    neto: totalVentas - totalGastos,
    topProductos: topProductos.slice(0, 5),
    mejorDia: mejorDiaConVentas,
    horaPico: horaPico || null,
    canjes: canjes
  };
}

/** Pestaña del resumen. Si el archivo la trae con el nombre anterior, se renombra en vez de crear otra. */
function obtenerHojaResumen(archivo) {
  const hoja = archivo.getSheetByName(HOJA_RESUMEN);
  if (hoja) return hoja;
  const anterior = archivo.getSheetByName(HOJA_RESUMEN_ANTERIOR);
  return anterior ? anterior.setName(HOJA_RESUMEN) : archivo.insertSheet(HOJA_RESUMEN, 0);
}

/**
 * Dibuja la pestaña del resumen como un reporte: título, números principales, gráficas y tablas.
 * Cada vez se borra y se vuelve a dibujar completa.
 *
 * Son dos mitades del mismo ancho (420 pixeles) separadas por una columna angosta:
 *   A margen | B C D mitad izquierda | E separación | F G H I mitad derecha | J margen
 */
function dibujarResumen(hoja, r) {
  const IZQUIERDA = { col: 2, columnas: 3 };
  const DERECHA = { col: 6, columnas: 4 };
  const ANCHOS = [16, 220, 90, 110, 28, 130, 97, 97, 96, 16];
  const ANCHO_MITAD = 420;
  const ALTO_FILA = 21;

  // clear() no quita las gráficas ni separa las celdas combinadas de la vez anterior
  hoja.getCharts().forEach(g => hoja.removeChart(g));
  const todo = hoja.getRange(1, 1, hoja.getMaxRows(), hoja.getMaxColumns());
  todo.breakApart();
  hoja.clear();

  hoja.setHiddenGridlines(true);
  hoja.setTabColor(COLOR.ciruelaOscuro);
  hoja.setRowHeights(1, hoja.getMaxRows(), ALTO_FILA);
  ANCHOS.forEach((ancho, i) => hoja.setColumnWidth(i + 1, ancho));
  todo.setFontFamily(FUENTE_TEXTO).setFontSize(10).setFontColor(COLOR.tinta).setVerticalAlignment("middle");

  // ---- Título ----
  hoja.getRange(1, 1, 2, ANCHOS.length).setBackground(COLOR.ciruela).setFontColor(COLOR.blanco);
  hoja.getRange(1, 2).setValue(`Resumen de ${r.mes}`)
    .setFontFamily(FUENTE_TITULOS).setFontWeight("bold").setFontSize(18);
  hoja.getRange(2, 2).setValue(`Actualizado: ${r.actualizado}. Esta hoja se rehace sola, escribe tus notas en otra pestaña.`)
    .setVerticalAlignment("top");
  hoja.setRowHeight(1, 46);
  hoja.setRowHeight(2, 28);

  // ---- Números principales: dos filas de cuatro recuadros ----
  const recuadro = (fila, col, columnas, rotulo, valor, formato, destacado) => {
    const arriba = hoja.getRange(fila, col, 1, columnas);
    const abajo = hoja.getRange(fila + 1, col, 1, columnas);
    if (columnas > 1) [arriba, abajo].forEach(c => c.merge());
    hoja.getRange(fila, col, 2, columnas)
      .setBackground(destacado ? COLOR.ciruelaOscuro : COLOR.rosaClaro).setHorizontalAlignment("center")
      // El borde blanco separa este recuadro del vecino
      .setBorder(null, true, null, true, null, null, COLOR.blanco, SpreadsheetApp.BorderStyle.SOLID_THICK);
    arriba.setValue(rotulo).setFontColor(destacado ? COLOR.blanco : COLOR.gris).setVerticalAlignment("bottom");
    abajo.setNumberFormat(formato).setValue(valor).setVerticalAlignment("top")
      .setFontFamily(FUENTE_TITULOS).setFontWeight("bold").setFontSize(18)
      .setFontColor(destacado ? COLOR.blanco : COLOR.tinta);
  };
  recuadro(4, 2, 1, "Ventas", r.totalVentas, PESOS);
  recuadro(4, 3, 2, "Gastos", r.totalGastos, PESOS);
  recuadro(4, 6, 2, "Neto (ventas menos gastos)", r.totalVentas - r.totalGastos, PESOS, true);
  recuadro(4, 8, 2, "Ticket promedio", r.ticketPromedio, PESOS);
  recuadro(7, 2, 1, "Órdenes", r.numOrdenes, ENTERO);
  recuadro(7, 3, 2, "Mejor día", r.mejorDia ? r.mejorDia.dia : "—", TEXTO);
  recuadro(7, 6, 2, "Hora pico", r.horaPico ? r.horaPico.hora : "—", TEXTO);
  recuadro(7, 8, 2, `Canjes (${r.puntosCanjeados} puntos)`, r.canjes, ENTERO);
  [4, 7].forEach(f => { hoja.setRowHeight(f, 28); hoja.setRowHeight(f + 1, 40); });
  [3, 6, 9].forEach(f => hoja.setRowHeight(f, f === 6 ? 8 : 16));

  // ---- Tablas ----
  const PESOS_O_RAYA = '$#,##0.00;-$#,##0.00;"–"';
  const ENTERO_O_RAYA = '0;-0;"–"';
  // Cada tabla llena el ancho de su mitad: si trae menos columnas, la primera se ensancha.
  // `formatos` va antes que los valores para que "13:00" se quede como texto.
  // Devuelve en qué filas quedó, para las gráficas y para saber dónde sigue la siguiente.
  const tabla = (fila, mitad, titulo, encabezados, formatos, renglones, conTotal) => {
    const extra = mitad.columnas - encabezados.length;
    const acomodar = (f, relleno) => [f[0]].concat(Array(extra).fill(relleno), f.slice(1));
    const celdas = [encabezados].concat(renglones).map(f => acomodar(f, ""));
    const rango = hoja.getRange(fila + 1, mitad.col, celdas.length, mitad.columnas);
    const ultima = fila + celdas.length;

    hoja.getRange(fila, mitad.col).setValue(titulo)
      .setFontFamily(FUENTE_TITULOS).setFontWeight("bold").setFontSize(12).setFontColor(COLOR.ciruelaOscuro);
    rango.setNumberFormats(celdas.map(() => acomodar(formatos, TEXTO))).setValues(celdas)
      .setHorizontalAlignment("right").setWrapStrategy(SpreadsheetApp.WrapStrategy.WRAP)
      .setBorder(null, null, true, null, null, true, COLOR.rosa, SpreadsheetApp.BorderStyle.SOLID);
    hoja.getRange(fila + 1, mitad.col, celdas.length, 1).setHorizontalAlignment("left");
    if (extra > 0) hoja.getRange(fila + 1, mitad.col, celdas.length, extra + 1).mergeAcross();
    hoja.getRange(fila + 1, mitad.col, 1, mitad.columnas).setFontWeight("bold").setFontColor(COLOR.gris);
    if (conTotal) hoja.getRange(ultima, mitad.col, 1, mitad.columnas).setFontWeight("bold").setBackground(COLOR.rosaClaro);
    hoja.setRowHeight(fila, 30);
    hoja.setRowHeights(fila + 1, celdas.length, 24);
    return { encabezado: fila + 1, filas: celdas.length, siguiente: ultima + 2 };
  };

  // Con ventas se aparta lugar arriba para las gráficas; sin ventas no hay nada que graficar
  const hayVentas = r.fechas.length > 0;
  const FILA_GRAFICAS = 10;
  const filasGraficaMes = 11;
  const filasGraficasChicas = 12;
  let fila = hayVentas ? FILA_GRAFICAS + filasGraficaMes + filasGraficasChicas : FILA_GRAFICAS;

  const productos = r.topProductos.slice(0, 15).map(p => [p.nombre, p.cantidad, p.monto]);
  const tablaProductos = tabla(fila, IZQUIERDA, "Productos más vendidos", ["Producto", "Piezas", "Ventas"], [TEXTO, ENTERO, PESOS],
    productos.length ? productos : [["Todavía no hay ventas", "", ""]]);

  const metodos = ["Efectivo", "Tarjeta", "Transferencia"]
    .map(m => [m, r.porMetodo[m], r.gastosPorMetodo[m] || 0]);
  const sinMetodo = r.totalVentas - metodos.reduce((suma, m) => suma + m[1], 0);
  if (Math.abs(sinMetodo) >= 0.005) metodos.push(["Otro", sinMetodo, 0]);
  metodos.push(["Total", r.totalVentas, r.totalGastos]);
  const tablaMetodos = tabla(fila, DERECHA, "Por método de pago", ["Método", "Ventas", "Gastos", "Neto"], [TEXTO, PESOS_O_RAYA, PESOS_O_RAYA, PESOS_O_RAYA],
    metodos.map(m => m.concat(m[1] - m[2])), true);

  const gastos = r.topGastos.slice(0, 10).map(g => [g.concepto, g.monto]);
  const otrosGastos = r.topGastos.slice(10);
  if (otrosGastos.length) {
    gastos.push([`Otros ${otrosGastos.length} conceptos`, otrosGastos.reduce((suma, g) => suma + g.monto, 0)]);
  }
  const tablaGastos = tabla(tablaMetodos.siguiente, DERECHA, "En qué se gastó", ["Concepto", "Monto"], [TEXTO, PESOS],
    gastos.length ? gastos : [["Todavía no hay gastos", ""]]);
  if (!hayVentas) return;

  fila = Math.max(tablaProductos.siguiente, tablaGastos.siguiente);
  const porFecha = tabla(fila, IZQUIERDA, "Día por día", ["Día del mes", "Órdenes", "Ventas"], [TEXTO, ENTERO_O_RAYA, PESOS_O_RAYA],
    r.fechas.map(f => [f.dia, f.ordenes, f.monto]));
  const porDia = tabla(fila, DERECHA, "Por día de la semana", ["Día", "Órdenes", "Ventas"], [TEXTO, ENTERO_O_RAYA, PESOS_O_RAYA],
    r.ordenDias.map(d => [d.dia, d.ordenes, d.monto]));
  const porHora = tabla(porDia.siguiente, DERECHA, "Por hora", ["Hora", "Órdenes", "Ventas"], [TEXTO, ENTERO_O_RAYA, PESOS_O_RAYA],
    r.horas.map(h => [h.hora, h.ordenes, h.monto]));

  // ---- Gráficas: leen de las tablas de abajo ----
  SpreadsheetApp.flush(); // las tablas quedan guardadas antes: así una gráfica con falla no se las lleva
  const grafica = (filaGrafica, col, ancho, alto, titulo, datos, colNombres, colValores, formato) => {
    try {
      hoja.insertChart(hoja.newChart().asColumnChart()
        .addRange(hoja.getRange(datos.encabezado, colNombres, datos.filas, 1))
        .addRange(hoja.getRange(datos.encabezado, colValores, datos.filas, 1))
        .setNumHeaders(1)
        .setOption("useFirstColumnAsDomain", true) // la primera columna son los nombres, aunque sean "1", "2"...
        .setPosition(filaGrafica, col, 0, 0)
        .setOption("width", ancho)
        .setOption("height", alto)
        .setOption("title", titulo)
        .setOption("titleTextStyle", { color: COLOR.ciruelaOscuro, fontName: FUENTE_TITULOS, fontSize: 16, bold: true })
        .setOption("colors", [COLOR.ciruela])
        .setOption("legend", { position: "none" })
        .setOption("bar", { groupWidth: "65%" })
        .setOption("hAxis", { textStyle: { color: COLOR.gris, fontSize: 11 } })
        .setOption("vAxis", {
          format: formato, minValue: 0,
          textStyle: { color: COLOR.gris, fontSize: 11 }, gridlines: { color: COLOR.rosaClaro }
        })
        .build());
      SpreadsheetApp.flush();
    } catch (e) {
      // Los números ya están escritos: que falte una gráfica no debe tirar el resumen
      hoja.getRange(filaGrafica, col).setValue(`No se pudo dibujar la gráfica "${titulo}": ${e}`).setFontColor(COLOR.gris);
    }
  };
  const anchoTotal = ANCHO_MITAD * 2 + ANCHOS[4];
  grafica(FILA_GRAFICAS, 2, anchoTotal, (filasGraficaMes - 1) * ALTO_FILA, "Ventas de cada día del mes", porFecha, 2, 4, "$#,##0");
  const filaChicas = FILA_GRAFICAS + filasGraficaMes;
  const altoChicas = (filasGraficasChicas - 1) * ALTO_FILA;
  grafica(filaChicas, 2, ANCHO_MITAD, altoChicas, "Ventas por día de la semana", porDia, 6, 9, "$#,##0");
  grafica(filaChicas, 6, ANCHO_MITAD, altoChicas, "Órdenes por hora", porHora, 6, 8, "0");
}

/** Lo ejecuta el activador diario: actualiza el resumen del mes (y el del mes pasado el día 1) */
function actualizarResumenDelMes() {
  const ahora = new Date();
  const actual = obtenerArchivoDelMes(ahora, false);
  if (actual) generarResumenMes(actual);

  if (partesFecha(ahora).dia === 1) {
    const ayer = new Date(ahora.getTime() - 24 * 3600000);
    const anterior = obtenerArchivoDelMes(ayer, false);
    if (anterior) generarResumenMes(anterior);
  }
}

/** Ejecútala UNA vez desde el editor: actualiza el resumen todas las noches a las 11 pm */
function instalarResumenDiario() {
  ScriptApp.getProjectTriggers()
    .filter(t => t.getHandlerFunction() === "actualizarResumenDelMes")
    .forEach(t => ScriptApp.deleteTrigger(t));
  ScriptApp.newTrigger("actualizarResumenDelMes").timeBased().everyDays(1).atHour(23)
    .inTimezone(ZONA_HORARIA).create();
  Logger.log("Listo: el resumen del mes se actualizará todos los días a las 11 pm.");
}

function responderJSON(obj) {
  return ContentService.createTextOutput(JSON.stringify(obj))
    .setMimeType(ContentService.MimeType.JSON);
}

// ======================================================================
// PASO OBLIGATORIO AL INSTALAR: ejecuta prepararTodo desde el editor y acepta
// los permisos (Drive, correo y activadores). Sin esto, la página muestra "Sin
// conexión" hasta que lo hagas. Después publica la Nueva versión.
// ======================================================================

function prepararTodo() {
  const ahora = new Date();
  const maestro = SpreadsheetApp.getActiveSpreadsheet();

  // Archivo del mes y pestaña de la semana (usa Drive)
  const archivo = obtenerArchivoDelMes(ahora, true);
  obtenerHojaSemana(archivo, ahora, true);

  // Hojas del archivo maestro, creadas aquí una sola vez para que dos dispositivos
  // no las creen al mismo tiempo la primera vez que abran la página
  obtenerHojaInsumos(maestro);
  obtenerHojaMaestro(HOJA_COMANDAS, ENCABEZADOS_COMANDAS);
  obtenerHojaMaestro(HOJA_CLIENTES, ENCABEZADOS_CLIENTES);

  // Estas dos líneas solo hacen que Google pida el permiso de correo y de activadores
  // (no envían ningún correo)
  MailApp.getRemainingDailyQuota();
  ScriptApp.getProjectTriggers();

  darFormatoProfesional();

  Logger.log(`Archivo del mes: ${archivo.getName()} → ${archivo.getUrl()}`);
  Logger.log(`Pestaña de esta semana: ${nombreHojaSemana(ahora)}`);
  Logger.log("Listo: permisos autorizados y hojas creadas. Ahora sí publica la Nueva versión.");
}

// Nombre anterior, por si ya lo tenías a la mano
function prepararMesActual() {
  prepararTodo();
}
