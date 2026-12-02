# Borrador de secciones del Documento de Arquitectura

Texto para copiar en `G4_SC603_J_Arquitectura.docx`. Las imágenes de los diagramas están en `docs/diagramas/`. El apéndice al final no se copia: lista lo que hay que alinear en otros documentos y en el código.

---

## 4.1.1 Aplicación

### Estilo de arquitectura

El sistema se construye como una **aplicación web monolítica, modular y organizada en capas**. Toda la aplicación (pantallas, lógica de negocio y acceso a datos) vive en un solo proyecto de Next.js escrito en TypeScript y se publica como **un único contenedor**. Dentro de ese contenedor, el código se divide por módulos funcionales (usuarios, empleados, planilla, gastos, calendario y dashboard) y, dentro de cada módulo, por capas con responsabilidades separadas.

Se eligió este estilo por las siguientes razones:

- **Tamaño del problema.** El sistema atiende a un solo supermercado, con dos puestos de trabajo (la oficina y la caja de servicios) y hasta 10 usuarios simultáneos (RQNF-009). Separar la aplicación en varios servicios independientes agregaría costo y complejidad sin un beneficio real.
- **Un solo lenguaje.** TypeScript se usa tanto en las pantallas como en el servidor, por lo que el equipo de cuatro personas trabaja con un mismo lenguaje, comparte tipos y validaciones, y cualquier integrante puede trabajar en cualquier parte del sistema.
- **Costo de operación.** Un único contenedor reduce el costo en la nube y simplifica el despliegue, el monitoreo y las copias de seguridad.
- **Crecimiento ordenado.** La división por módulos permite agregar nuevos módulos administrativos sin reconstruir el sistema (RQNF-008). Si en el futuro un módulo creciera lo suficiente, su carpeta y sus contratos de servicio permitirían separarlo sin reescribir los demás.

### Capas de la aplicación

| Capa | Responsabilidad | Ubicación en el proyecto | Tecnologías |
| --- | --- | --- | --- |
| Presentación | Dibujar las pantallas y atender la interacción del usuario (formularios, pestañas, ventanas modales, paginación). | `src/app` (páginas y rutas), `src/features/*/components` (vistas de cada módulo), `src/components/ui` (sistema de diseño) | React 19, Next.js 16 (App Router), Tailwind CSS 4, Material Symbols |
| Control de acceso y entrada | Verificar la sesión y el permiso antes de entregar datos o ejecutar una acción, y validar en el servidor todo dato que llega del navegador. | `src/proxy.ts`, `src/lib/auth.ts`, `src/lib/sessions.ts`, `src/lib/permissions.ts`, `src/features/*/validation.ts`, `src/lib/validation.ts` | Next.js (Server Components y Server Actions), TypeScript |
| Lógica de negocio | Aplicar las reglas del negocio: cálculos de planilla, cargas sociales, impuesto sobre la renta, beneficios laborales, recurrencia y estados de los gastos. | `src/services` (contratos e implementación), `src/lib/payroll-rates.ts`, `src/lib/benefits.ts`, `src/features/expenses/recurrence.ts`, `src/features/expenses/status.ts` | TypeScript, pruebas con `node:test` |
| Acceso a datos | Leer y guardar la información, con transacciones cuando una operación modifica varios registros (RQNF-012). | `src/lib/db.ts`, `prisma/schema.prisma`, `prisma/migrations` | Prisma ORM 7 con el adaptador `@prisma/adapter-pg` |
| Datos e integraciones | Almacenar la información y conectarse con servicios externos. | Base de datos y servicios de AWS | PostgreSQL 17, Amazon S3, Amazon SES |

Las capas solo se comunican con la capa inmediatamente inferior. Las pantallas nunca consultan la base de datos directamente: siempre pasan por el control de acceso y por los servicios.

### Flujo de una consulta (lectura)

1. El navegador solicita una pantalla, por ejemplo la lista de gastos.
2. `proxy.ts` hace una verificación preliminar: si no existe la cookie de sesión, redirige a la pantalla de inicio de sesión. Esta verificación es solo una optimización y no reemplaza el control de acceso.
3. La página, que es un **Server Component** (se ejecuta en el servidor), llama a `requirePermission("expenses.view")`. Esta función valida la sesión contra la base de datos, revisa el tiempo de inactividad y confirma que el rol tenga el permiso.
4. La página llama al servicio correspondiente (`ExpensesService`), que consulta PostgreSQL mediante Prisma, con filtros y paginación (RQNF-003).
5. El servidor entrega a la vista del navegador **solo los datos que la pantalla necesita**. Por ejemplo, si el rol no tiene el permiso `payroll.salaries`, los montos salariales no se incluyen en la respuesta.
6. La vista del navegador (un componente de cliente) muestra los datos y atiende la interacción.

### Flujo de una modificación (escritura)

1. El usuario envía un formulario, por ejemplo para registrar un pago.
2. El formulario invoca una **Server Action** (una función que se ejecuta en el servidor).
3. La Server Action verifica el permiso con `requirePermission("expenses.edit")`. Esta verificación es obligatoria en cada acción, porque las Server Actions pueden recibir solicitudes directas y no solo las que vienen de la interfaz.
4. La Server Action valida los datos en el servidor con las mismas reglas que usa el formulario. Si hay errores, devuelve un `Result` con los errores por campo (RQNF-002 y RQNF-006).
5. El servicio guarda el cambio con Prisma. Si la operación toca varios registros, se ejecuta como una transacción completa (RQNF-012).
6. La acción registra el cambio en la bitácora con `audit()`.
7. La acción actualiza la caché del servidor (`updateTag`, `revalidatePath` o `refresh`), de modo que la pantalla muestra de inmediato la información actualizada.

### Renderizado y caché

El proyecto usa **Cache Components** de Next.js 16 (`cacheComponents: true` en `next.config.ts`). Las partes que dependen de la sesión del usuario se leen dentro de un límite `<Suspense>`: mientras se cargan, el usuario ve el indicador de carga de `loading.tsx`, y el resto de la pantalla se muestra sin esperar. La aplicación se compila en modo `standalone`, lo que produce un servidor de Node.js pequeño y autosuficiente que se empaqueta en la imagen de Docker.

### Formato común de respuesta

Todas las operaciones de los servicios responden con el mismo formato (`Result` y `ServiceError`): un resultado exitoso con sus datos o un error con un código (validación, duplicado, no encontrado, sin permiso o conflicto), un mensaje y los errores por campo. Así, todas las pantallas muestran los errores de la misma forma.

### Tareas programadas

Los avisos de vencimiento de gastos se envían con una tarea diaria. Un programador de AWS (EventBridge Scheduler) inicia, una vez al día, un contenedor con la imagen de tareas (`jobs`), construida desde el mismo código y la misma versión que la aplicación. La tarea busca los vencimientos que deben avisarse ese día, envía los correos con Amazon SES y registra cada aviso en `NotificationLog`. Como la base de datos no permite registrar dos veces el mismo aviso (vencimiento más fecha de aviso), la tarea puede volver a ejecutarse sin enviar correos duplicados.

### Relación entre la arquitectura, las tecnologías y los lenguajes

| Tecnología | Versión | Lenguaje | Función en la arquitectura |
| --- | --- | --- | --- |
| Node.js | 24 | JavaScript (ejecución de TypeScript compilado) | Entorno de ejecución del servidor. |
| Next.js | 16.4 | TypeScript | Marco de la aplicación: rutas, Server Components, Server Actions, caché y compilación. |
| React | 19.3 | TypeScript (TSX) | Construcción de las pantallas con componentes reutilizables. |
| Tailwind CSS | 4 | CSS | Estilos del sistema de diseño (sección 4.5.2). |
| Prisma ORM | 7.10 | TypeScript y Prisma Schema Language | Acceso a datos con tipos, definición del esquema y migraciones versionadas. |
| PostgreSQL | 17 | SQL y PL/pgSQL | Almacenamiento de la información y reglas de integridad en la propia base de datos. |
| Docker | Actual | Dockerfile | Empaquetado de la aplicación en una imagen que se ejecuta igual en las computadoras del equipo y en AWS. |
| Amazon Web Services | No aplica | No aplica | Alojamiento del contenedor, la base de datos, los archivos y el envío de correos (sección 4.6.2). |

### Estado de la implementación

Durante la primera etapa del proyecto, las pantallas se construyeron sobre una implementación de demostración de los servicios, con datos ficticios en memoria (`src/services/demo`). El inicio de sesión, las sesiones y la bitácora ya usan PostgreSQL. Los servicios de cada módulo se reemplazan, uno por uno, por su implementación con Prisma en el servidor, siguiendo los flujos descritos en esta sección. Los contratos de los servicios (`src/services/contracts.ts`) no cambian, por lo que el reemplazo no afecta las reglas del negocio.

### Diagrama de arquitectura

Figura 1. Arquitectura de la aplicación (`docs/diagramas/arquitectura-aplicacion.png`).

```mermaid
flowchart TB
  subgraph cliente ["Navegador: Google Chrome en Windows (RQNF-004)"]
    Vistas["Vistas de cliente: formularios, tablas, modales"]
    Inactividad["Temporizador de inactividad: 10 minutos"]
  end

  subgraph servidor ["Contenedor Next.js"]
    Proxy["proxy.ts: verificación preliminar de la cookie"]
    Paginas["Server Components: páginas"]
    Acciones["Server Actions: una por operación"]
    subgraph seguridad ["Control de acceso"]
      Permisos["requirePermission y sesiones"]
      Validacion["Validación en el servidor"]
    end
    subgraph negocio ["Lógica de negocio"]
      Servicios["Servicios por módulo"]
      Calculos["Cálculos de planilla y beneficios"]
    end
    Bitacora["audit: bitácora"]
    Prisma["Prisma ORM"]
    Tarea["Tarea diaria de avisos"]
  end

  subgraph datos ["Datos y servicios externos"]
    PG[("PostgreSQL")]
    S3["Amazon S3: documentos y comprobantes"]
    SES["Amazon SES: correos de aviso"]
  end

  Vistas -->|"HTTPS: solicitud de página"| Proxy
  Vistas -->|"HTTPS: envío de formulario"| Acciones
  Inactividad -->|"mantener sesión"| Acciones
  Proxy --> Paginas
  Paginas --> Permisos
  Acciones --> Permisos
  Acciones --> Validacion
  Permisos --> Servicios
  Validacion --> Servicios
  Servicios --> Calculos
  Servicios --> Prisma
  Acciones --> Bitacora
  Bitacora --> Prisma
  Prisma --> PG
  Servicios --> S3
  Tarea --> Servicios
  Tarea --> SES
  Paginas -->|"solo los datos permitidos"| Vistas
```

---

## 4.2 Seguridad: cambios al texto actual

El texto actual se mantiene. Solo se agregan o reemplazan los párrafos indicados.

### En "Autenticación", agregar después de la viñeta del mensaje «Usuario o contraseña incorrectos»

- Para evitar ataques que prueban muchas contraseñas, después de 5 intentos fallidos con un mismo usuario en 15 minutos, ese usuario queda bloqueado durante 15 minutos. Los intentos se cuentan a partir de los registros de inicio de sesión fallido de la bitácora, y el bloqueo también queda registrado.

### En "Autorización según el perfil de usuario", agregar al final

Además de verificar el permiso, el servidor entrega a cada pantalla únicamente los datos que el rol puede ver. Por ejemplo, cuando un usuario no tiene el permiso `payroll.salaries`, los montos salariales se eliminan de la respuesta en el servidor y nunca llegan al navegador. Toda la información que se recibe del navegador se valida nuevamente en el servidor, aunque el formulario ya la haya validado, porque las acciones del servidor pueden recibir solicitudes que no provienen de la interfaz.

### Reemplazar el párrafo de "Comunicación segura y certificados"

La información que viaja entre el navegador y el servidor se protege con HTTPS (RQNF-011). El certificado TLS se emite con AWS Certificate Manager y se instala en el balanceador de carga (Application Load Balancer), que solo acepta TLS 1.2 o superior y redirige cualquier solicitud HTTP a HTTPS. La aplicación envía el encabezado HSTS para que el navegador use siempre la conexión cifrada, y la cookie de sesión de tipo Secure solo se envía por HTTPS. La conexión entre la aplicación y la base de datos también va cifrada con TLS.

### En "Protección de los datos", reemplazar la segunda y la tercera viñeta

- Las credenciales de la base de datos se guardan en AWS Secrets Manager y se entregan al contenedor al iniciar. No forman parte del código ni de la imagen de Docker. El archivo `.env` solo se usa en las computadoras del equipo, con datos ficticios.
- La base de datos y los archivos se guardan cifrados: la base de datos con AWS KMS y los documentos en Amazon S3 con cifrado del lado del servidor. El almacenamiento de documentos bloquea todo acceso público. Cada descarga se autoriza primero en la aplicación y después se entrega mediante un enlace temporal que vence en 5 minutos. Los archivos se aceptan solo en los formatos permitidos (PDF e imágenes) y con un tamaño máximo de 10 MB.
- La red se configura para que cada componente reciba solo el tráfico que necesita: el balanceador acepta conexiones desde Internet únicamente por HTTPS, la aplicación solo acepta conexiones del balanceador y la base de datos solo acepta conexiones de la aplicación y no es accesible desde Internet.
- Los permisos en AWS siguen el principio de acceso mínimo. La aplicación solo puede leer y guardar archivos en su almacenamiento de documentos y enviar correos desde la dirección verificada. Cada integrante del equipo tiene su propia cuenta con verificación en dos pasos (MFA), y la cuenta raíz de AWS no se usa para el trabajo diario.
- La base de datos genera copias de seguridad automáticas diarias, que se conservan durante 35 días y permiten recuperar la información de cualquier momento de ese período. Las copias se guardan en AWS, separadas del servidor de la base de datos (riesgo R01 del documento de alcance). Los documentos guardan sus versiones anteriores, por lo que un archivo reemplazado o eliminado por error se puede recuperar. Antes de la entrega se hace una prueba de restauración, y las pruebas se realizan con datos ficticios.

### En "Bitácora de actividad", reemplazar la oración sobre la tabla de solo agregar registros y la de conservación

La tabla de bitácora solo permite agregar registros: un mecanismo de la propia base de datos (un trigger) rechaza cualquier intento de modificarlos o eliminarlos, tanto desde la aplicación como desde una consulta directa, incluso si lo intenta un usuario con el rol Administrador (HU-12). Las credenciales de la base de datos solo las tienen la aplicación, a través de AWS Secrets Manager, y las personas autorizadas del equipo. Los registros se conservan **al menos** 24 meses y se consultan de forma paginada, con filtros por usuario, tipo de acción y rango de fechas.

### Agregar al final de la sección: "Monitoreo"

La aplicación envía sus registros de funcionamiento a Amazon CloudWatch. Se configuran alarmas que avisan por correo al equipo cuando la aplicación responde con errores, cuando deja de responder, cuando la base de datos se queda sin espacio o con uso alto de procesador, y cuando falla la tarea diaria de avisos. Además, una alerta de presupuesto (AWS Budgets) avisa si el costo mensual supera el monto acordado.

### Figura del flujo de autenticación (pasa a ser la Figura 2)

Reemplazar la imagen actual de la Figura 1 por `docs/diagramas/flujo-autenticacion.png`, que agrega el paso del bloqueo por intentos fallidos. Como la sección 4.1.1 aparece antes y contiene la Figura 1 (arquitectura de la aplicación), esta figura pasa a ser la **Figura 2**: cambiar el pie a «Figura 2. Flujo de autenticación y autorización del sistema.» y la frase «En la Figura 1 se muestra el flujo…» por «En la Figura 2 se muestra el flujo…».

```mermaid
flowchart TB
  Inicio["Usuario ingresa usuario y contraseña"] --> Campos{"¿Campos completos?"}
  Campos -->|No| ErrorCampos["Mensaje por campo"]
  Campos -->|Sí| Bloqueo{"¿5 intentos fallidos en 15 minutos?"}
  Bloqueo -->|Sí| Bloqueado["Usuario bloqueado 15 minutos"]
  Bloqueo -->|No| Clave{"¿Usuario y contraseña correctos? scrypt"}
  Clave -->|No| Incorrecto["«Usuario o contraseña incorrectos» y registro en bitácora"]
  Clave -->|Sí| Activa{"¿Cuenta activa?"}
  Activa -->|No| Inactiva["Sin acceso y registro en bitácora"]
  Activa -->|Sí| Temporal{"¿Contraseña temporal vencida? 48 horas"}
  Temporal -->|Sí| Vencida["Solicitar restablecimiento al administrador"]
  Temporal -->|No| Sesion["Crear sesión: token aleatorio, hash en la base, cookie httpOnly Secure"]
  Sesion --> Cambio{"¿Debe cambiar la contraseña?"}
  Cambio -->|Sí| Cambiar["Pantalla de cambio de contraseña"]
  Cambio -->|No| Solicitud["Cada solicitud a una pantalla o acción"]
  Cambiar --> Solicitud
  Solicitud --> Valida{"¿Sesión válida, menos de 10 minutos de inactividad y cuenta activa?"}
  Valida -->|No| Login["Pantalla de inicio de sesión"]
  Valida -->|Sí| Permiso{"¿El rol tiene el permiso?"}
  Permiso -->|No| SinPermiso["Pantalla «Sin permiso», sin datos"]
  Permiso -->|Sí| Datos["Mostrar solo los datos permitidos"]
```

---

## 4.5.1 Interfaces (tabla completa de reemplazo)

Reemplazar el párrafo introductorio y la tabla actual por lo siguiente.

Las interfaces del sistema se organizan en seis grupos: los servicios de negocio, el formato común de respuesta, las acciones del servidor, las interfaces de seguridad y datos, las interfaces externas con servicios de AWS y los componentes de la interfaz de usuario. Los servicios, las acciones y las interfaces de seguridad y datos se ejecutan **únicamente en el servidor**. Las pantallas del navegador nunca acceden a la base de datos ni a los servicios: reciben los datos ya filtrados desde el servidor y envían los cambios mediante las acciones del servidor. Como las pantallas dependen solo de los contratos de los servicios, la implementación de cada servicio puede cambiar sin modificar las pantallas.

| Nombre | Descripción |
| --- | --- |
| **Servicios de negocio** | |
| UsersService | Gestión de usuarios: listar y filtrar, consultar el detalle, crear, editar, activar o desactivar, cambiar el rol, restablecer la contraseña y cambiar la contraseña propia (HU-3 a HU-8, HU-10 y HU-11). |
| RolesService | Consulta y administración de los roles y de los permisos que tiene cada uno. |
| AuditService | Consulta de la bitácora de actividad con filtros por usuario, acción y fechas. Es de solo lectura: no ofrece modificar ni eliminar registros (HU-12). |
| EmployeesService | Gestión de empleados y sus expedientes: datos personales, estado activo o inactivo, historial laboral, vacaciones, incapacidades, documentos y adelantos salariales. |
| PayrollService | Gestión de planillas: crear y editar planillas, cerrarlas, verificar el archivo de la CCSS, generar colillas, registrar horas y permisos, consultar la información salarial, administrar las tasas y calcular liquidaciones. Las operaciones que modifican varias líneas se ejecutan como una transacción (RQNF-012). |
| ExpensesService | Gestión de gastos y obligaciones: registrar, editar y eliminar gastos, registrar y anular pagos, finalizar recurrencias, administrar categorías y configurar las notificaciones. |
| CalendarService | Entrega los eventos administrativos de cada mes para mostrarlos en el calendario. |
| DashboardService | Entrega el resumen del dashboard y las comparaciones de gastos y de planillas entre períodos, calculadas con consultas de agregación en la base de datos. |
| **Formato común de respuesta** | |
| Result y ServiceError | Cada operación devuelve un resultado exitoso con sus datos o un error con un código (validación, duplicado, no encontrado, sin permiso o conflicto), un mensaje y los errores por campo para mostrarlos en los formularios (RQNF-002). |
| **Acciones del servidor** | |
| Server Actions por módulo | Cada módulo tiene sus acciones en `src/app/(app)/<módulo>/actions.ts`, una por operación que modifica datos. Cada acción sigue siempre el mismo orden: verifica el permiso, valida los datos en el servidor, llama al servicio, registra la bitácora y actualiza la caché. Ninguna acción confía en que la interfaz haya validado o filtrado los datos. |
| **Seguridad y datos** | |
| Verificación preliminar (proxy) | Redirige a la pantalla de inicio de sesión cuando la solicitud no trae la cookie de sesión. Es solo una optimización: el control de acceso real lo hacen `requirePermission` y las sesiones. |
| Permisos (requirePermission) | Contrato de autorización del servidor: define los ocho permisos del sistema y verifica que el usuario tenga el permiso requerido antes de mostrar una página o ejecutar una acción. |
| Sesión (auth y sessions) | Crea, valida y elimina las sesiones, y entrega el usuario actual con su rol y sus permisos. Controla el vencimiento por inactividad (RQNF-007) y el bloqueo por intentos fallidos. |
| Bitácora del servidor (audit) | Registra en la bitácora cada acción relevante, indicando quién la realizó y sobre qué elemento. |
| Acceso a la base de datos | Capa de acceso a PostgreSQL mediante Prisma. El esquema de las tablas está definido en un único archivo y se modifica con migraciones versionadas. |
| Actualización de la caché | Después de guardar un cambio, la acción del servidor actualiza la información en caché (`updateTag`, `revalidatePath` o `refresh` de Next.js) para que la pantalla muestre los datos nuevos de inmediato. |
| **Interfaces externas** | |
| Amazon S3 | Almacenamiento privado de documentos de empleados, comprobantes de incapacidades, respaldos de gastos y comprobantes de pago. La aplicación guarda la referencia del archivo en la tabla `StoredFile` y entrega cada descarga con un enlace temporal, después de verificar el permiso. |
| Amazon SES | Envío de los correos de aviso de vencimiento a los destinatarios configurados. |
| Tarea diaria de avisos (EventBridge Scheduler) | Ejecuta una vez al día la tarea que busca los vencimientos por avisar, envía los correos y registra cada envío en `NotificationLog`, sin repetir avisos ya enviados. |
| **Interfaz de usuario** | |
| Componentes de interfaz | Conjunto de componentes reutilizables: botones, campos de formulario, tablas con paginación, ventanas modales y de confirmación, mensajes de aviso, notificaciones emergentes, pestañas, tarjetas, insignias de estado y carga de archivos. |
| Navegación | Menú lateral único para todo el sistema. Muestra solo las opciones para las que el rol del usuario tiene permiso. Ocultar una opción es solo una ayuda visual; el control de acceso se hace en el servidor. |

---

## 4.6 Componentes

### 4.6.1 Servidor de pruebas

Las pruebas se realizan en dos niveles. Ambos usan **la misma imagen de Docker** que el servidor de producción, de modo que lo que se prueba es exactamente lo que se publica.

**Nivel 1: ambiente local en las computadoras del equipo**

Se usa durante todo el desarrollo para las pruebas diarias, las pruebas automatizadas y la revisión de cada cambio antes de subirlo a GitHub.

| Característica | Detalle |
| --- | --- |
| Equipo | Computadoras personales de los integrantes del equipo. |
| Software requerido | Docker Desktop, Node.js 24, `make` y Git. |
| Base de datos | Contenedor `postgres:17-alpine`, la misma versión principal que en producción. Solo acepta conexiones desde la propia computadora (`127.0.0.1:5434`) y guarda los datos en un volumen de Docker (`db-data`), que se conserva al apagar los contenedores. |
| Aplicación en modo desarrollo | `make dev` inicia la aplicación en `http://localhost:3010` y muestra los cambios al instante mientras se programa. |
| Aplicación en modo producción | `make app` construye la imagen de producción, aplica las migraciones pendientes en un contenedor de un solo uso (`migrate`) e inicia la aplicación en `http://localhost:3100`. Es la misma imagen que se ejecuta en AWS. |
| Pruebas automatizadas | `make test` ejecuta las pruebas (`node:test`) sobre una base de datos separada (`gastos_test`), sin tocar los datos de desarrollo. Cubren los cálculos de cargas sociales, impuesto sobre la renta y beneficios laborales, las contraseñas, las sesiones y las reglas de la base de datos. |
| Revisión de código | `npm run lint` revisa el código con ESLint y `npm run build` confirma que la aplicación compila sin errores. |
| Datos | Solo datos ficticios. `make seed` crea los roles y el usuario administrador inicial, y `make reset` borra la base de desarrollo y la vuelve a crear desde cero. |

**Nivel 2: ambiente de prueba en AWS durante el período de prueba**

Antes de la aprobación del supermercado, el ambiente de AWS descrito en la sección 4.6.2 funciona como ambiente de pruebas de aceptación. Así se evita pagar un ambiente adicional.

| Característica | Detalle |
| --- | --- |
| Infraestructura | La misma de producción (sección 4.6.2), con el contenedor en capacidad Spot para reducir el costo. |
| Datos | Datos ficticios o de ejemplo, nunca información real de los colaboradores. |
| Usuarios | El equipo y los representantes del supermercado, con cuentas de prueba para cada rol. |
| Pruebas que se realizan | Pruebas de aceptación con el supermercado, pruebas de rendimiento con datos equivalentes a varios años (riesgo R13 y RQNF-003), prueba de acceso con HTTPS desde los equipos con Windows y Google Chrome de la oficina y la caja (RQNF-004) y prueba de restauración de una copia de seguridad (riesgo R01). |
| Al terminar | Si el supermercado aprueba el sistema, este mismo ambiente se convierte en el servidor de producción siguiendo la lista de la sección 4.6.2. |

### 4.6.2 Servidor de producción

El servidor de producción se aloja en Amazon Web Services, en la región `us-east-1` (Norte de Virginia). La aplicación se ejecuta como un contenedor administrado por AWS, sin servidores que el equipo tenga que mantener o actualizar.

| Característica | Detalle |
| --- | --- |
| Cómputo | Amazon ECS con AWS Fargate: 1 tarea con 0,5 vCPU, 1 GB de memoria y 20 GB de almacenamiento temporal. Es suficiente para los 10 usuarios simultáneos que pide RQNF-009. |
| Tipo de capacidad | Fargate Spot durante el período de prueba (menor costo, pero AWS puede interrumpir la tarea con un aviso de 2 minutos, y ECS la vuelve a iniciar). Después de la aprobación, capacidad regular (bajo demanda) para evitar interrupciones. |
| Imagen | Imagen de Docker basada en `node:24-alpine`, compilada en modo `standalone`, que se ejecuta con un usuario sin privilegios (`node`). Se guarda en Amazon ECR, etiquetada con el identificador del commit de Git. |
| Balanceador de carga | Application Load Balancer con certificado de AWS Certificate Manager. Acepta HTTPS en el puerto 443 con TLS 1.2 o superior y redirige el puerto 80 a HTTPS. Revisa la salud de la aplicación consultando `/login`. |
| Dominio | Dominio propio del sistema, apuntado al balanceador de carga. |
| Red | Una VPC con subredes en dos zonas de disponibilidad, como lo exige AWS para el balanceador y la base de datos. La aplicación está en una subred pública con dirección IP pública, protegida por su grupo de seguridad, lo que evita el costo de un NAT Gateway. La base de datos está en subredes privadas. |
| Grupos de seguridad | El balanceador acepta los puertos 443 y 80 desde Internet. La aplicación solo acepta el puerto 3000 desde el balanceador. La base de datos solo acepta el puerto 5432 desde la aplicación. |
| Base de datos | Amazon RDS for PostgreSQL 17 (sección 4.6.3). |
| Archivos | Bucket privado de Amazon S3, con cifrado, bloqueo de acceso público y versiones de los archivos. |
| Correo | Amazon SES para enviar los avisos, con el dominio verificado (DKIM, SPF y DMARC) y con acceso de producción aprobado por AWS para poder enviar a cualquier destinatario. |
| Tareas programadas | EventBridge Scheduler inicia la tarea diaria de avisos. La tarea usa la imagen `jobs`, construida desde el mismo commit que la aplicación, y termina al acabar. |
| Migraciones | Antes de cada versión nueva se ejecuta una tarea de un solo uso con la imagen `migrate` (`prisma migrate deploy`). |
| Secretos | AWS Secrets Manager guarda la cadena de conexión a la base de datos (`DATABASE_URL`) y ECS la entrega al contenedor al iniciar. |
| Registros y alarmas | Los registros de la aplicación se envían a Amazon CloudWatch Logs y se conservan 90 días. Las alarmas descritas en la sección 4.2 avisan al equipo por correo. |
| Actualizaciones sin interrupción | Al publicar una versión, ECS inicia la tarea nueva y solo detiene la anterior cuando la nueva está sana. |
| Recuperación | Las copias de seguridad automáticas permiten recuperar la base de datos de cualquier momento de los últimos 35 días, con una pérdida máxima de unos 5 minutos de información. Si falla la tarea de la aplicación, ECS la reemplaza automáticamente. |

**Procedimiento de publicación de una versión**

1. Revisar y aprobar el cambio en GitHub y unirlo a la rama principal.
2. Construir las imágenes `runner`, `migrate` y `jobs` para la arquitectura `linux/amd64` (las computadoras con procesador Apple Silicon deben indicarla al construir).
3. Subir las tres imágenes a Amazon ECR con la etiqueta del commit.
4. Ejecutar la tarea de migración y confirmar que terminó sin errores.
5. Actualizar el servicio de ECS con la imagen nueva y verificar que la aplicación responde.

**Paso de período de prueba a producción**

1. Unir las migraciones en una sola migración inicial, como indica el README del proyecto.
2. Crear una base de datos limpia, aplicar la migración y ejecutar la carga inicial (roles y usuario administrador).
3. Cambiar la capacidad del servicio de Spot a capacidad regular.
4. Cargar la información real por etapas, revisándola contra los registros en papel.
5. Confirmar que las copias de seguridad automáticas están activas y que las alarmas funcionan.

### 4.6.3 Base de datos

**Herramientas de Construcción**

| Herramienta | Detalle |
| --- | --- |
| Entorno de Desarrollo | Visual Studio Code, Prisma Studio y `psql` (cliente de línea de comandos de PostgreSQL). |
| Lenguaje | SQL (dialecto de PostgreSQL), PL/pgSQL para los triggers y Prisma Schema Language para definir el esquema. |
| Sistema Gestor de Base de Datos | PostgreSQL 17: en contenedor `postgres:17-alpine` en el ambiente local y Amazon RDS for PostgreSQL 17 en AWS. |

**Características del servidor de base de datos en AWS**

| Característica | Detalle |
| --- | --- |
| Instancia | `db.t3.micro` (2 vCPU, 1 GB de memoria), en una sola zona de disponibilidad. |
| Almacenamiento | 20 GB de tipo gp3, cifrado con AWS KMS. |
| Acceso | No es accesible desde Internet. Solo acepta conexiones de la aplicación, cifradas con TLS. |
| Copias de seguridad | Automáticas y diarias, conservadas durante 35 días, con recuperación a cualquier momento de ese período. |
| Zona horaria | Las fechas y horas se guardan en UTC (`timestamptz`), y las fechas del negocio sin hora (`date`). La aplicación calcula "hoy" con la zona horaria de Costa Rica (`America/Costa_Rica`). |

**Justificación**

Se eligió PostgreSQL porque cumple todas las necesidades del sistema, no tiene costo de licencia y tiene soporte completo tanto en Prisma como en Amazon RDS. Además, permite que la propia base de datos haga cumplir reglas del negocio que, de lo contrario, dependerían solo del código:

- **Períodos que no se traslapan.** Las restricciones de exclusión (`EXCLUDE USING gist` con rangos de fechas `daterange` y la extensión `btree_gist`) impiden que se traslapen los períodos de planilla, las vacaciones e incapacidades activas de un empleado y las vigencias de las tarifas. Además, garantizan que un vencimiento tenga como máximo un pago vigente. SQL Server no ofrece un mecanismo equivalente.
- **Bitácora de solo agregar registros.** Un trigger en PL/pgSQL rechaza cualquier modificación o eliminación de la bitácora (HU-12).
- **Validaciones en la base de datos.** Las restricciones `CHECK` aseguran montos, horas y días positivos, porcentajes entre 0 y 100, avisos entre 1 y 10 días y archivos de 10 MB como máximo (riesgo R11).
- **Datos sin duplicados.** Los índices únicos evitan empleados repetidos por tipo y número de identificación, categorías repetidas y avisos enviados dos veces (RQNF-010).
- **Tipos de datos adecuados.** Los montos se guardan como decimales exactos (`numeric(14,2)`), sin errores de redondeo. Los permisos de cada rol se guardan como una lista (`text[]`) y el detalle de la bitácora como JSON.
- **Transacciones.** Las operaciones que modifican varios registros de una planilla se guardan completas o se revierten completas (RQNF-012).
- **Consultas históricas.** Las comparaciones entre períodos del dashboard se calculan con consultas de agregación sobre índices por fecha, sin necesidad de un almacén de datos separado, porque el volumen de información de un solo supermercado es pequeño (RQNF-003).
- **Mismo motor en todos los ambientes.** Se usa PostgreSQL 17 en el ambiente local y en AWS, por lo que las pruebas reflejan el comportamiento real de producción.

### 4.6.4 Diagrama entidad-relación

Figura 3. Modelo entidad-relación (`docs/diagramas/modelo-entidad-relacion.png`).

El diagrama se genera a partir del esquema de la base de datos (`prisma/schema.prisma`) y se mantiene en `docs/modelo-entidad-relacion.md`, junto con las reglas del modelo. Copiar también el apartado "Reglas del modelo" de ese archivo, que explica los estados calculados, el historial sin tablas adicionales, las reglas que hace cumplir la base de datos y las tarifas con vigencia.

### 4.6.5 Diagrama de infraestructura

Figura 4. Diagrama de infraestructura (`docs/diagramas/infraestructura.png`).

El diagrama muestra cómo se conectan los componentes de la infraestructura en AWS, tanto entre sí como con los usuarios y con el equipo de desarrollo:

| Componente | Función |
| --- | --- |
| Usuarios | Personal de la oficina (planilla) y de la caja de servicios (gastos), con Google Chrome en Windows. |
| DNS | Traduce el dominio del sistema a la dirección del balanceador de carga. |
| Application Load Balancer y AWS Certificate Manager | Reciben las conexiones HTTPS, administran el certificado TLS y envían las solicitudes a la aplicación. |
| Amazon ECS con AWS Fargate | Ejecuta el contenedor de la aplicación, la tarea de migración y la tarea diaria de avisos. |
| Amazon RDS for PostgreSQL | Base de datos, en subredes privadas, con copias de seguridad automáticas. |
| Amazon S3 | Almacenamiento privado y cifrado de documentos y comprobantes. |
| Amazon SES | Envío de los correos de aviso. |
| EventBridge Scheduler | Inicia la tarea diaria de avisos. |
| AWS Secrets Manager | Guarda la cadena de conexión a la base de datos. |
| Amazon ECR | Guarda las imágenes de Docker de cada versión. |
| Amazon CloudWatch | Recibe los registros de la aplicación y envía las alarmas. |
| GitHub y equipo de desarrollo | Control de versiones del código. El equipo construye las imágenes y las publica en Amazon ECR. |

```mermaid
flowchart TB
  Usuarios["Usuarios: oficina y caja, Chrome en Windows"]
  Equipo["Equipo de desarrollo"]
  GitHub["GitHub: repositorio"]
  DNS["DNS: dominio del sistema"]

  subgraph aws ["AWS, región us-east-1"]
    subgraph vpc ["VPC con subredes en 2 zonas de disponibilidad"]
      subgraph publica ["Subredes públicas"]
        ALB["Application Load Balancer + certificado ACM"]
        App["ECS Fargate: contenedor Next.js, 0,5 vCPU, 1 GB"]
        Tarea["ECS Fargate: tarea diaria de avisos"]
        Migrar["ECS Fargate: tarea de migración"]
      end
      subgraph privada ["Subredes privadas"]
        RDS[("RDS PostgreSQL 17: db.t3.micro, 20 GB, cifrada")]
      end
    end
    S3["S3: documentos, privado y cifrado"]
    SES["SES: correos de aviso"]
    Programador["EventBridge Scheduler: una vez al día"]
    Secretos["Secrets Manager: DATABASE_URL"]
    ECR["ECR: imágenes de Docker"]
    CloudWatch["CloudWatch: registros y alarmas"]
    Copias["Copias automáticas de RDS: 35 días"]
  end

  Usuarios -->|"HTTPS 443"| DNS
  DNS --> ALB
  ALB -->|"puerto 3000"| App
  App -->|"TLS, puerto 5432"| RDS
  Tarea -->|"TLS, puerto 5432"| RDS
  Migrar -->|"TLS, puerto 5432"| RDS
  App -->|"enlaces temporales"| S3
  Programador --> Tarea
  Tarea --> SES
  SES -->|"correo"| Usuarios
  Secretos -.->|"al iniciar"| App
  Secretos -.-> Tarea
  Secretos -.-> Migrar
  ECR -.->|"imagen"| App
  App -.->|"registros"| CloudWatch
  RDS -.-> Copias
  CloudWatch -->|"alarmas por correo"| Equipo
  Equipo -->|"git push"| GitHub
  Equipo -->|"docker push"| ECR
```

---

## Apéndice (no se copia al documento)

### Inconsistencias que hay que corregir en otros documentos

- **Factibilidad, escenario 1:** dice "NestJS y React". Cambiar a "Next.js y React en un único contenedor". También dice que las pruebas se harían "en las computadoras del equipo"; cambiarlo por los dos niveles de la sección 4.6.1.
- **Factibilidad, tabla de costos de AWS:**
  - SES aparece como "Solo Inbound". Los avisos necesitan envío de correos (outbound).
  - Agregar el Application Load Balancer (unos 16 a 18 USD al mes), ECR, CloudWatch, Secrets Manager (menos de 1 USD al mes) y el dominio.
  - Agregar las direcciones IPv4 públicas: AWS cobra unos 3,65 USD al mes por cada una. El balanceador usa una por zona (2) y la tarea una más, unos 11 USD al mes en total. Aun así es más barato que un NAT Gateway (unos 32 USD al mes más el tráfico).
  - Indicar que Spot se usa solo durante el período de prueba y que después se pasa a capacidad regular, que cuesta más.
- **Plantilla de Arquitectura, 4.6.3:** reemplazar la tabla de SQL Server Management Studio, Transact-SQL y SQL Server 2017.
- **Comentario en `src/services/index.ts`:** dice que los servicios reales harán "fetch a los endpoints del backend". Contradice la decisión de un único contenedor con servicios en el servidor; actualizarlo cuando se reemplace la implementación de demostración.

### Supuestos que hay que confirmar

- Región de AWS `us-east-1`.
- Que exista un dominio o que se vaya a comprar uno (lo necesitan el certificado TLS y SES).
- La publicación de versiones es manual, porque el repositorio todavía no tiene GitHub Actions.
- **Ley N.º 8968:** la información se guarda fuera de Costa Rica. El supermercado debe confirmar, con asesoría legal, el consentimiento o la notificación a los colaboradores sobre el tratamiento de sus datos.

### Trabajo de código que este documento asume

El documento describe la arquitectura objetivo. Estos puntos todavía no existen en el código y hay que implementarlos para que el documento sea cierto:

1. Reemplazar `demoServices` por servicios con Prisma en el servidor (`server-only`) y cambiar cada pantalla para que lea los datos en un Server Component y los reciba como props. Eliminar `useQuery` y `notifyDataChanged`.
2. Crear las Server Actions por módulo en `src/app/(app)/<módulo>/actions.ts`, con permiso, validación, bitácora y actualización de caché.
3. Eliminar los montos salariales en el servidor cuando el rol no tiene `payroll.salaries` (hoy `src/features/access/salary-amount.tsx` solo los oculta en el navegador).
4. Bloqueo por 5 intentos fallidos en 15 minutos en `src/app/login/actions.ts`, contando los `login.failure` de `AuditLog`.
5. Encabezado HSTS en `next.config.ts` y `sslmode=require` en `DATABASE_URL` de AWS.
6. Integración con S3 (subida, enlaces temporales de 5 minutos y lista de formatos permitidos) y con SES, y la tarea diaria de avisos con su propia imagen (`jobs`), construida desde el mismo commit.
7. Bloquear también `TRUNCATE` en la bitácora. El trigger actual cubre `UPDATE` y `DELETE` fila por fila, pero `TRUNCATE` vacía la tabla sin pasar por él. Se agrega un trigger por sentencia en las reglas escritas a mano de la migración `init`: `CREATE TRIGGER audit_log_no_truncate BEFORE TRUNCATE ON "AuditLog" FOR EACH STATEMENT EXECUTE FUNCTION audit_log_append_only();`
8. Calcular "hoy" con `America/Costa_Rica`. El servidor funciona en UTC, por lo que sin este cambio un vencimiento de hoy aparecería como vencido desde las 6:00 p. m. hora de Costa Rica.
