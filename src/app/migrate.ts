import { getStorageName } from "@App/pkg/utils/utils";
import { db } from "./repo/dao";
import type { Script, ScriptAndCode } from "./repo/scripts";
import { ScriptCodeDAO, ScriptDAO } from "./repo/scripts";
import type { Subscribe } from "./repo/subscribe";
import { SubscribeDAO } from "./repo/subscribe";
import type { Value } from "./repo/value";
import { ValueDAO } from "./repo/value";
import type { Permission } from "./repo/permission";
import { PermissionDAO } from "./repo/permission";
import { DocumentationSite } from "./const";
import { v4 as uuidv4 } from "uuid";

// 迁移数据到chrome.storage
export function migrateToChromeStorage() {
  // 默认使用的事务，这里加个延时，用db.open()打开数据库后，再执行
  setTimeout(async () => {
    try {
      // 迁移脚本
      const scripts = await db.table("scripts").toArray();
      const scriptDAO = new ScriptDAO();
      const scriptCodeDAO = new ScriptCodeDAO();
      console.log("开始迁移脚本数据", scripts.length);
      await Promise.all(
        // 不处理 Promise.reject ?
        scripts.map(async (script: ScriptAndCode) => {
          const {
            uuid,
            name,
            namespace,
            author,
            originDomain,
            subscribeUrl,
            type,
            sort,
            status,
            runStatus,
            metadata,
            createtime,
            checktime,
            code,
            checkUpdateUrl,
            downloadUrl,
            selfMetadata,
            config,
            error,
            updatetime,
            lastruntime,
            nextruntime,
          } = script;
          const s = await scriptDAO.save({
            uuid,
            name,
            namespace,
            author,
            originDomain,
            origin,
            checkUpdateUrl,
            downloadUrl,
            metadata,
            selfMetadata,
            subscribeUrl,
            config,
            type,
            status,
            sort,
            runStatus,
            error,
            createtime,
            updatetime,
            checktime,
            lastruntime,
            nextruntime,
          });
          return scriptCodeDAO
            .save({
              uuid: s.uuid,
              code,
            })
            .catch((e) => {
              console.log("脚本代码迁移失败", e);
              return Promise.reject(e);
            });
        })
      );
      // 迁移订阅
      const subscribe = await db.table("subscribe").toArray();
      const subscribeDAO = new SubscribeDAO();
      if (subscribe.length) {
        await Promise.all(
          subscribe.map((s: Subscribe) => {
            const { url, name, code, author, scripts, metadata, status, createtime, updatetime, checktime } = s;
            return subscribeDAO.save({
              url,
              name,
              code,
              author,
              scripts,
              metadata,
              status,
              createtime,
              updatetime,
              checktime,
            });
          })
        );
      }
      console.log("订阅数据迁移完成", subscribe.length);
      // 迁移value
      interface MV2Value {
        id: number;
        scriptId: number;
        storageName?: string;
        key: string;
        value: any;
        createtime: number;
        updatetime: number;
      }
      const values = await db.table("value").toArray();
      const valueDAO = new ValueDAO();
      const valueMap = new Map<string, Value>();
      await Promise.all(
        values.map((v: MV2Value) => {
          const { scriptId, key, value, createtime } = v;
          return db
            .table("scripts")
            .where("id")
            .equals(scriptId)
            .first((script: Script) => {
              if (script) {
                let data: { [key: string]: any } = {};
                if (!valueMap.has(script.uuid)) {
                  valueMap.set(script.uuid, {
                    uuid: script.uuid,
                    storageName: getStorageName(script),
                    data: data,
                    createtime,
                    updatetime: 0,
                  });
                } else {
                  data = valueMap.get(script.uuid)!.data;
                }
                data[key] = value;
              }
            });
        })
      );
      // 保存到数据库
      await Promise.all(
        Array.from(valueMap.keys()).map((uuid) => {
          const { storageName, data, createtime } = valueMap.get(uuid)!;
          return valueDAO.save(storageName!, {
            uuid,
            storageName,
            data,
            createtime,
            updatetime: 0,
          });
        })
      );
      console.log("脚本value数据迁移完成", values.length);
      // 迁移permission
      const permissions = await db.table("permission").toArray();
      const permissionDAO = new PermissionDAO();
      await Promise.all(
        permissions.map((p: Permission & { scriptId: number }) => {
          const { scriptId, permission, permissionValue, createtime, updatetime, allow } = p;
          return db
            .table("scripts")
            .where("id")
            .equals(scriptId)
            .first((script: Script) => {
              if (script) {
                return permissionDAO.save({
                  uuid: script.uuid,
                  permission,
                  permissionValue,
                  createtime,
                  updatetime,
                  allow,
                });
              }
            });
        })
      );
      console.log("脚本permission数据迁移完成", permissions.length);
      // 打开页面，告知数据储存+升级至了mv3，重启一次扩展
      setTimeout(async () => {
        const scripts = await scriptDAO.all();
        console.log("脚本数据迁移完成", scripts.length);
        if (scripts.length > 0) {
          chrome.tabs.create({
            url: `${DocumentationSite}/docs/change/v0.17/`,
          });
          setTimeout(() => {
            chrome.runtime.reload();
          }, 1000);
        }
      }, 2000);
    } catch (e) {
      console.error("脚本数据迁移失败", e);
    }
  }, 200);
}

// 从旧版 webextension 存储结构迁移（storage.local: scr:/code:/val: 前缀）
async function migrateFromOldWebextensionStorage() {
  console.log(`qqq:migrate`)
  const markerKey = "__migrated_from_old_webextension__";
  const getAll = () =>
    new Promise<{ [key: string]: any }>((resolve) => {
      chrome.storage.local.get(null, (res) => {
        resolve(res || {});
      });
    });
  const setMany = (obj: { [key: string]: any }) =>
    new Promise<void>((resolve) => {
      chrome.storage.local.set(obj, () => resolve());
    });

  try {
    const all = await getAll();
    if (all[markerKey]) {
      console.log(`qqq:migrate: got marker, exit`)
      return;
    }

    const hasNewScripts = Object.keys(all).some((k) => k.startsWith("script:"));
    if (hasNewScripts) {
      console.log(`qqq:migrate: has new scripts, set marker and exit`)
      await setMany({ [markerKey]: true });
      return;
    }
    
    const oldScriptKeys = Object.keys(all).filter((k) => k.startsWith("scr:"));
    if (oldScriptKeys.length === 0) {
      console.log(`qqq:migrate: no old scripts, set marker and exit`)
      await setMany({ [markerKey]: true });
      return;
    }

    const scriptDAO = new ScriptDAO();
    scriptDAO.enableCache(); // ensures _save updates global cache
    const scriptCodeDAO = new ScriptCodeDAO();
    // scriptDAO.enableCache() already enables its scriptCodeDAO internally, but this is safe.
    scriptCodeDAO.enableCache();

    const valueDAO = new ValueDAO();
    valueDAO.enableCache(); // keep value cache in sync too

    console.log(`qqq:migrate: processing ${oldScriptKeys.length} old scripts`)

    for (const scrKey of oldScriptKeys) {
      const old: any = all[scrKey];
      if (!old || typeof old !== "object") continue;
      
      if (old.config?.removed === 1) continue;

      const meta = old.meta || {};
      const custom = old.custom || {};
      const props = old.props || {};

      const name: string = custom.name || meta.name || "";
      if (!name) continue;
      const namespace: string = meta.namespace || "";
      const version: string = meta.version || "0.0.0";
      const uuid: string = props.uuid || uuidv4();
      const enabled: boolean = old.config?.enabled === 1;
      const originUrl: string =
        custom.lastInstallURL || meta.downloadURL || custom.downloadURL || meta.updateURL || custom.updateURL || "";
      let originDomain: string | undefined = undefined;
      try {
        if (originUrl) originDomain = new URL(originUrl).hostname;
      } catch {}

      const scMeta: { [key: string]: string[] } = {};
      scMeta.name = [name];
      scMeta.namespace = [namespace];
      if (version) scMeta.version = [version];
      if (Array.isArray(meta.include) && meta.include.length) scMeta.include = meta.include;
      if (Array.isArray(meta.match) && meta.match.length) scMeta.match = meta.match;
      if (Array.isArray(meta.exclude) && meta.exclude.length) scMeta.exclude = meta.exclude;
      if (Array.isArray(meta.grant) && meta.grant.length) scMeta.grant = meta.grant;
      if (Array.isArray(meta.require) && meta.require.length) scMeta.require = meta.require;
      if (meta.runAt) scMeta["run-at"] = [meta.runAt];
      if (meta.noframes) scMeta.noframes = ["true"];
      if (meta.downloadURL) scMeta.downloadurl = [meta.downloadURL];
      if (meta.updateURL) scMeta.updateurl = [meta.updateURL];
      if (meta.resources && typeof meta.resources === "object") {
        const resList: string[] = [];
        for (const key of Object.keys(meta.resources)) {
          const url = meta.resources[key];
          if (url) resList.push(`${key} ${url}`);
        }
        if (resList.length) scMeta.resource = resList;
      }

      // Ensure @connect exists (default to wildcard)
      if (!Array.isArray(scMeta.connect) || scMeta.connect.length === 0) {
        scMeta.connect = ["*"];
      }

      const selfMetadata: { [key: string]: any } = {};
      if (Array.isArray(custom.exclude) && custom.exclude.length) selfMetadata.exclude = custom.exclude;
      if (Array.isArray(custom.include) && custom.include.length) selfMetadata.include = custom.include;
      if (Array.isArray(custom.match) && custom.match.length) selfMetadata.match = custom.match;

      const script: Script = {
        uuid,
        name,
        namespace,
        author: meta.author,
        originDomain,
        origin: originUrl,
        checkUpdate: true,
        checkUpdateUrl: (scMeta.updateurl && scMeta.updateurl[0]) || originUrl,
        downloadUrl: (scMeta.downloadurl && scMeta.downloadurl[0]) || originUrl,
        metadata: scMeta,
        selfMetadata,
        subscribeUrl: undefined,
        config: undefined,
        type: 1,
        status: enabled ? 1 : 2,
        sort: typeof props.position === "number" ? props.position : 0,
        runStatus: "complete",
        error: undefined,
        createtime: typeof props.lastModified === "number" ? props.lastModified : Date.now(),
        updatetime: typeof props.lastUpdated === "number" ? props.lastUpdated : Date.now(),
        checktime: Date.now(),
        lastruntime: undefined,
        nextruntime: undefined,
      };

      console.log(`migrate: add script ${script.name}`);

      await scriptDAO.save(script);
      const oldId = props.id;
      const codeKey = typeof oldId === "number" || typeof oldId === "string" ? `code:${oldId}` : undefined;
      const codeVal = codeKey ? all[codeKey] : undefined;
      if (typeof codeVal === "string") {
        console.log(`migrate: add code for script ${script.name}`);
        await scriptCodeDAO.save({ uuid: script.uuid, code: codeVal });
      } else {
        console.log(`migrate: missing code for script ${script.name}`);
      }

      const valKey = typeof oldId === "number" || typeof oldId === "string" ? `val:${oldId}` : undefined;
      const valObj = valKey ? all[valKey] : undefined;
      if (valObj && typeof valObj === "object") {
        const storageName = getStorageName(script);
        await valueDAO.save(storageName, {
          uuid: script.uuid,
          storageName,
          data: valObj,
          createtime: Date.now(),
          updatetime: 0,
        });
      }
    }

    await setMany({ [markerKey]: true });
    // Give storage a moment to settle, then reload so all views see fresh cache
    setTimeout(() => chrome.runtime.reload(), 500);
    console.log("migration finished");
  } catch (e: any) {
    console.error(`migrage:error: ${e.message}`, e);
  }
}

// 0.10.0重构,重命名字段,统一使用小峰驼
function renameField() {
  db.version(16)
    .stores({
      scripts:
        "++id,&uuid,name,namespace,author,originDomain,subscribeUrl,type,sort,status," +
        "runStatus,createtime,updatetime,checktime",
      logger: "++id,level,createtime",
      // export: "++id,&scriptId",
    })
    .upgrade(async (tx) => {
      await tx.table("export").clear();
      return tx
        .table("scripts")
        .toCollection()
        .modify((script: { [key: string]: any }) => {
          if (script.origin_domain) {
            script.originDomain = script.origin_domain;
          }
          if (script.checkupdate_url) {
            script.checkUpdateUrl = script.checkupdate_url;
          }
          if (script.download_url) {
            script.downloadUrl = script.download_url;
          }
        });
    });
  db.version(17).stores({
    // export是0.10.x时的兼容性处理
    export: "++id,&scriptId",
  });
  // 将脚本数据迁移到chrome.storage
  db.version(18).upgrade(() => {
    migrateToChromeStorage();
  });
  return db.open();
}

export default function migrate() {
  // 数据库索引定义,每一次变动必须更新version
  db.version(1).stores({
    scripts: "++id,&uuid,name,namespace,author,origin_domain,type,status,createtime,updatetime,checktime",
  });
  db.version(2).stores({
    logger: "++id,level,origin,createtime",
    permission: "++id,[scriptId+permission+permissionValue],createtime,updatetime",
  });
  db.version(3).stores({
    logger: "++id,level,title,origin,createtime",
  });
  db.version(4).stores({
    value: "++id,scriptId,namespace,key,createtime",
  });
  db.version(5).stores({
    logger: "++id,level,origin,createtime,title,[origin+title],[level+origin+title]",
  });
  db.version(6).stores({
    scripts: "++id,&uuid,name,namespace,author,origin_domain,type,status,runStatus,createtime,updatetime,checktime",
  });
  db.version(7).stores({
    resource: "++id,&url,content,type,createtime,updatetime",
    resourceLink: "++id,url,scriptId,createtime",
  });
  db.version(8).stores({
    logger: "++id,level,origin,createtime",
  });
  db.version(9).stores({
    logger: "++id,level,scriptId,origin,createtime",
  });
  db.version(10)
    .stores({
      scripts:
        "++id,&uuid,name,namespace,author,origin_domain,type,sort,status,runStatus,createtime,updatetime,checktime",
    })
    .upgrade((tx) => {
      return tx
        .table("scripts")
        .toCollection()
        .modify((script: Script) => {
          script.sort = 0;
        });
    });
  db.version(11).stores({
    export: "++id,&uuid,scriptId",
  });
  db.version(12)
    .stores({
      value: "++id,scriptId,storageName,key,createtime",
    })
    .upgrade((tx) => {
      return tx
        .table("value")
        .toCollection()
        .modify((value) => {
          if (value.namespace) {
            value.storageName = value.namespace;
            delete value.namespace;
          }
        });
    });
  db.version(13).stores({
    subscribe: "++id,&url,createtime,updatetime,checktime",
    scripts:
      "++id,&uuid,name,namespace,author,origin_domain,subscribeUrl,type,sort,status,runStatus,createtime,updatetime,checktime",
    sync: "++id,&key,[user+device+type],createtime",
  });
  db.version(14).stores({
    value: "++id,[scriptId+key],[storageName+key]",
  });
  db.version(15).stores({
    permission: "++id,scriptId,[scriptId+permission+permissionValue],createtime,updatetime",
  });
  // 使用小峰驼统一命名规范
  renameField();
  // 追加：从旧版 webextension 存储迁移至新存储结构
  migrateFromOldWebextensionStorage();
}
