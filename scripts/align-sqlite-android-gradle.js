import { readFileSync, writeFileSync } from 'node:fs'
import { resolve } from 'node:path'

const projectRoot = process.cwd()
const appGradlePath = resolve(projectRoot, 'android/build.gradle')
const sqliteGradlePath = resolve(projectRoot, 'node_modules/@capacitor-community/sqlite/android/build.gradle')
const appGradle = readFileSync(appGradlePath, 'utf8')
const sqliteGradle = readFileSync(sqliteGradlePath, 'utf8')
const appPluginVersion = appGradle.match(/classpath\s+['"]com\.android\.tools\.build:gradle:([^'"]+)['"]/)?.[1]

if (!appPluginVersion) {
  throw new Error('Could not determine the Android Gradle Plugin version from android/build.gradle.')
}

const updatedSqliteGradle = sqliteGradle.replace(
  /classpath\s+(['"])com\.android\.tools\.build:gradle:[^'"]+\1/,
  `classpath 'com.android.tools.build:gradle:${appPluginVersion}'`,
)

if (updatedSqliteGradle !== sqliteGradle) {
  writeFileSync(sqliteGradlePath, updatedSqliteGradle)
  console.log(`Aligned Capacitor SQLite Android Gradle Plugin to ${appPluginVersion}.`)
}
